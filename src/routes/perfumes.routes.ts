import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { requireAuth, requireAdmin } from '../middlewares/auth';

const router = Router();
// Listas de valores permitidos (Whitelist) para validação no servidor
const ALLOWED_GENDERS = ['MASCULINO', 'FEMININO', 'COMPARTILHAVEL'];
const ALLOWED_VOLUMES = [50, 100];


// READ (Listar) -> GET /api/perfumes (Acesso Público)
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const conditions: string[] = [];
    const values: unknown[] = [];
// Monta a cláusula WHERE dinamicamente usando placeholders ($1, $2...)
    if (req.query.gender) {
      values.push(String(req.query.gender).trim().toUpperCase());
      conditions.push(`gender = $${values.length}`);
    }

    if (req.query.search) {
      values.push(`%${String(req.query.search).trim()}%`);
      // ILIKE faz busca case-insensitive tanto no nome do contratipo quanto na inspiração olfativa
      conditions.push(`(name ILIKE $${values.length} OR inspired_by ILIKE $${values.length})`);
    }

    if (req.query.accord) {
      values.push(JSON.stringify([String(req.query.accord).trim()]));
      conditions.push(`accords @> $${values.length}::jsonb`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await pool.query(
      `SELECT * FROM perfumes ${whereClause} ORDER BY id ASC`,
      values
    );

    return res.status(200).json({ perfumes: result.rows });
  } catch (error) {
    next(error);
  }
});

// READ (Detalhar) -> GET /api/perfumes/:id (Acesso Público)
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    const result = await pool.query('SELECT * FROM perfumes WHERE id = $1', [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Perfume não encontrado' });
    }

    return res.status(200).json({ perfume: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// CREATE -> POST /api/perfumes (Protegido: exige login + perfil ADMIN)
router.post('/', requireAuth, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { name, inspired_by, gender, accords, volume_ml, price_cents, stock, image_url } = req.body;

    if (!name || !String(name).trim() || !inspired_by || !String(inspired_by).trim()) {
      return res.status(400).json({ error: 'Nome e inspiração são obrigatórios.' });
    }

    const normalizedGender = String(gender || '').trim().toUpperCase();
    if (!ALLOWED_GENDERS.includes(normalizedGender)) {
      return res.status(400).json({ error: 'Gênero inválido. Use MASCULINO, FEMININO ou COMPARTILHAVEL.' });
    }

    const volume = Number(volume_ml);
    if (!ALLOWED_VOLUMES.includes(volume)) {
      return res.status(400).json({ error: 'Volume inválido. Use 50 ou 100 ml.' });
    }

    const price = Number(price_cents);
    if (!Number.isInteger(price) || price <= 0) {
      return res.status(400).json({ error: 'Preço em centavos deve ser um inteiro maior que zero.' });
    }

    const initialStock = stock !== undefined ? Number(stock) : 0;
    if (!Number.isInteger(initialStock) || initialStock < 0) {
      return res.status(400).json({ error: 'Estoque deve ser um número inteiro maior ou igual a zero.' });
    }

    const accordsArray = Array.isArray(accords) ? accords.map((a) => String(a).trim()) : [];

    // Insere no PostgreSQL e devolve o registro
    const result = await pool.query(
      `INSERT INTO perfumes (name, inspired_by, gender, accords, volume_ml, price_cents, stock, image_url)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
       RETURNING *`,
      [
        String(name).trim(),
        String(inspired_by).trim(),
        normalizedGender,
        JSON.stringify(accordsArray),
        volume,
        price,
        initialStock,
        image_url ? String(image_url).trim() : null,
      ]
    );

    return res.status(201).json({ perfume: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// UPDATE (Parcial) -> PATCH /api/perfumes/:id (Protegido: exige login + perfil ADMIN)
router.patch('/:id', requireAuth, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    const { name, inspired_by, gender, accords, volume_ml, price_cents, stock, image_url } = req.body;

    // Valida apenas os campos que foram efetivamente enviados na requisição
    let normalizedGender: string | null = null;
    if (gender !== undefined) {
      normalizedGender = String(gender).trim().toUpperCase();
      if (!ALLOWED_GENDERS.includes(normalizedGender)) {
        return res.status(400).json({ error: 'Gênero inválido. Use MASCULINO, FEMININO ou COMPARTILHAVEL.' });
      }
    }

    let volume: number | null = null;
    if (volume_ml !== undefined) {
      volume = Number(volume_ml);
      if (!ALLOWED_VOLUMES.includes(volume)) {
        return res.status(400).json({ error: 'Volume inválido. Use 50 ou 100 ml.' });
      }
    }

    let price: number | null = null;
    if (price_cents !== undefined) {
      price = Number(price_cents);
      if (!Number.isInteger(price) || price <= 0) {
        return res.status(400).json({ error: 'Preço em centavos deve ser um inteiro maior que zero.' });
      }
    }

    let updatedStock: number | null = null;
    if (stock !== undefined) {
      updatedStock = Number(stock);
      if (!Number.isInteger(updatedStock) || updatedStock < 0) {
        return res.status(400).json({ error: 'Estoque deve ser um número inteiro maior ou igual a zero.' });
      }
    }

    let accordsJson: string | null = null;
    if (accords !== undefined) {
      if (!Array.isArray(accords)) {
        return res.status(400).json({ error: 'Acordes devem ser enviados como uma lista.' });
      }
      accordsJson = JSON.stringify(accords.map((a) => String(a).trim()));
    }

    // COALESCE($1, name): se o campo veio null (não enviado), mantém o valor atual da coluna no banco
    const result = await pool.query(
      `UPDATE perfumes
       SET name = COALESCE($1, name),
           inspired_by = COALESCE($2, inspired_by),
           gender = COALESCE($3, gender),
           accords = COALESCE($4::jsonb, accords),
           volume_ml = COALESCE($5, volume_ml),
           price_cents = COALESCE($6, price_cents),
           stock = COALESCE($7, stock),
           image_url = COALESCE($8, image_url)
       WHERE id = $9
       RETURNING *`,
      [
        name !== undefined ? String(name).trim() : null,
        inspired_by !== undefined ? String(inspired_by).trim() : null,
        normalizedGender,
        accordsJson,
        volume,
        price,
        updatedStock,
        image_url !== undefined ? (image_url ? String(image_url).trim() : null) : null,
        id,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Perfume não encontrado' });
    }

    return res.status(200).json({ perfume: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// DELETE -> DELETE /api/perfumes/:id
router.delete('/:id', requireAuth, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    const result = await pool.query('DELETE FROM perfumes WHERE id = $1 RETURNING id', [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Perfume não encontrado' });
    }

    return res.status(204).send();
  } catch (error: any) {
    // Código 23503 no PostgreSQL = Foreign Key Violation
    if (error.code === '23503') {
      return res.status(409).json({ error: 'Não é possível excluir um perfume que já possui pedidos registrados.' });
    }
    next(error);
  }
});

export default router;