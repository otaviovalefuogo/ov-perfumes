import { Router, Request, Response, NextFunction } from 'express';
import { pool } from '../db';
import { requireAuth, requireAdmin } from '../middlewares/auth';

const router = Router();

// Whitelists de regras de negócio para checkout e ciclo de vida do pedido
const ALLOWED_PAYMENTS = ['PIX', 'NA_ENTREGA'];
const ALLOWED_DELIVERIES = ['RETIRADA', 'ENTREGA_LOCAL', 'CORREIOS'];
const ALLOWED_STATUSES = ['PENDING', 'PAID', 'DELIVERED', 'CANCELED'];

interface OrderItemInput {
  perfume_id: number;
  quantity: number;
}
// CREATE (Checkout Transacional) -> POST /api/orders (Exige usuário logado)
router.post('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  const { items, payment_method, delivery_method, delivery_address } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'O pedido deve conter pelo menos um item.' });
  }

  for (const item of items) {
    const perfumeId = Number(item.perfume_id);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(perfumeId) || perfumeId <= 0 || !Number.isInteger(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'Cada item deve ter perfume_id e quantity inteiros maiores que zero.' });
    }
  }

  const normalizedPayment = String(payment_method || '').trim().toUpperCase();
  if (!ALLOWED_PAYMENTS.includes(normalizedPayment)) {
    return res.status(400).json({ error: 'Forma de pagamento inválida. Use PIX ou NA_ENTREGA.' });
  }

  const normalizedDelivery = String(delivery_method || '').trim().toUpperCase();
  if (!ALLOWED_DELIVERIES.includes(normalizedDelivery)) {
    return res.status(400).json({ error: 'Método de entrega inválido. Use RETIRADA, ENTREGA_LOCAL ou CORREIOS.' });
  }

  const requiresAddress = normalizedDelivery === 'ENTREGA_LOCAL' || normalizedDelivery === 'CORREIOS';
  if (requiresAddress && (!delivery_address || !String(delivery_address).trim())) {
    return res.status(400).json({ error: 'Informe o endereço completo para entregas.' });
  }

  // Reserva uma conexão exclusiva do Pool para executar uma Transação SQL ACID  
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    let totalCents = 0;
    const processedItems: Array<{
      perfume_id: number;
      perfume_name: string;
      quantity: number;
      unit_price_cents: number;
    }> = [];

    for (const item of items as OrderItemInput[]) {
      //FOR UPDATE trava a linha do perfume até o COMMIT, impedindo venda duplicada simultânea
      // busca o preço real direto do banco para o cliente nunca conseguir manipular o valor no navegador
      const perfumeResult = await client.query(
        'SELECT id, name, price_cents, stock FROM perfumes WHERE id = $1 FOR UPDATE',
        [Number(item.perfume_id)]
      );

      if (perfumeResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: `Perfume ID ${item.perfume_id} não encontrado.` });
      }

      const perfume = perfumeResult.rows[0];

      if (perfume.stock < Number(item.quantity)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Estoque insuficiente para ${perfume.name}. Disponível: ${perfume.stock}.`,
        });
      }
      // Desconta a quantidade comprada do estoque
      await client.query(
        'UPDATE perfumes SET stock = stock - $1 WHERE id = $2',
        [Number(item.quantity), perfume.id]
      );

      totalCents += perfume.price_cents * Number(item.quantity);
      processedItems.push({
        perfume_id: perfume.id,
        perfume_name: perfume.name,
        quantity: Number(item.quantity),
        unit_price_cents: perfume.price_cents,
      });
    }

    // Cria o cabeçalho do pedido vinculado ao ID do JWT
    const orderResult = await client.query(
      `INSERT INTO orders (user_id, payment_method, delivery_method, delivery_address, total_cents)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        req.user!.id,
        normalizedPayment,
        normalizedDelivery,
        requiresAddress ? String(delivery_address).trim() : null,
        totalCents,
      ]
    );

    const createdOrder = orderResult.rows[0];
    // Salva cada item comprado na tabela associativa order_items congelando o preço unitário 
    for (const pItem of processedItems) {
      await client.query(
        `INSERT INTO order_items (order_id, perfume_id, quantity, unit_price_cents)
         VALUES ($1, $2, $3, $4)`,
        [createdOrder.id, pItem.perfume_id, pItem.quantity, pItem.unit_price_cents]
      );
    }

    // Confirma todas as alterações no banco de forma atômica 
    await client.query('COMMIT');

    return res.status(201).json({
      order: createdOrder,
      items: processedItems,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

// READ -> GET /api/orders (Cliente vê apenas os seus; Admin vê todos os pedidos)
router.get('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const isAdmin = req.user!.role === 'ADMIN';
    const values: unknown[] = [];
    let whereClause = '';

    if (!isAdmin) {
      values.push(req.user!.id);
      whereClause = 'WHERE o.user_id = $1';
    }

    // JOIN entre orders, users, order_items e perfumes + json_agg para já retornar cada pedido com seu array de itens
    const result = await pool.query(
      `SELECT o.*, u.name AS customer_name, u.email AS customer_email,
              COALESCE(
                json_agg(
                  json_build_object(
                    'perfume_id', oi.perfume_id,
                    'perfume_name', p.name,
                    'quantity', oi.quantity,
                    'unit_price_cents', oi.unit_price_cents
                  )
                ) FILTER (WHERE oi.id IS NOT NULL), '[]'
              ) AS items
       FROM orders o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN perfumes p ON p.id = oi.perfume_id
       ${whereClause}
       GROUP BY o.id, u.name, u.email
       ORDER BY o.created_at DESC`,
      values
    );

    return res.status(200).json({ orders: result.rows });
  } catch (error) {
    next(error);
  }
});

// UPDATE (Status + Estorno de Estoque) -> PATCH /api/orders/:id/status (Apenas ADMIN)
router.patch('/:id/status', requireAuth, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID inválido.' });
  }

  const normalizedStatus = String(req.body.status || '').trim().toUpperCase();
  if (!ALLOWED_STATUSES.includes(normalizedStatus)) {
    return res.status(400).json({ error: 'Status inválido. Use PENDING, PAID, DELIVERED ou CANCELED.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Trava o pedido para evitar dois cliques simultâneos de cancelamento estornando estoque em dobro
    const currentOrder = await client.query(
      'SELECT id, status FROM orders WHERE id = $1 FOR UPDATE',
      [id]
    );

    if (currentOrder.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pedido não encontrado.' });
    }

    const previousStatus = currentOrder.rows[0].status;

    // Regra de negócio: se o pedido não estava cancelado e agora foi cancelado, devolve os itens ao estoque
    if (previousStatus !== 'CANCELED' && normalizedStatus === 'CANCELED') {
      const orderItems = await client.query(
        'SELECT perfume_id, quantity FROM order_items WHERE order_id = $1',
        [id]
      );

      for (const item of orderItems.rows) {
        await client.query(
          'UPDATE perfumes SET stock = stock + $1 WHERE id = $2',
          [item.quantity, item.perfume_id]
        );
      }
    }

    const updatedOrder = await client.query(
      'UPDATE orders SET status = $1 WHERE id = $2 RETURNING *',
      [normalizedStatus, id]
    );

    await client.query('COMMIT');
    return res.status(200).json({ order: updatedOrder.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

export default router;