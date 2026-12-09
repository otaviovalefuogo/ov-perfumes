import { Router, Request, Response, NextFunction} from 'express';
import { pool } from '../db';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { requireAuth } from '../middlewares/auth';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET não configurado no .env');
}
// Retorna os dados do usuário atualmente autenticado
router.get('/me', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, role FROM users WHERE id = $1',
      [req.user!.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    return res.status(200).json({ user: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post('/register', async (req: Request, res: Response) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Preencha todos os campos.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ error: 'A senha deve ter entre 8 e 72 caracteres.' });
    }

    const userExists = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );
    // HTTP 409 Conflict
    if (userExists.rows.length > 0) {
      return res.status(409).json({ error: 'E-mail já cadastrado.' });
    }
// Gera hash irreversível com salt automático (custo 10)
    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email,role',
      [name, normalizedEmail, passwordHash]
    );

    return res.status(201).json({
      message: 'Usuário criado com sucesso!',
      user: result.rows[0],
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Erro interno ao registrar usuário.' });
  }
});
router.post('/login', async (req: Request, res: Response) => {
    try{
        const{email,password}=req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Informe e-mail e senha.' });
        }
        const normalizedEmail = String(email).trim().toLowerCase();

        const result = await pool.query(
            'SELECT id, name, email, password_hash,role FROM users WHERE email = $1',
            [normalizedEmail]
        );

        const user = result.rows[0];
        
        if(!user){
            return res.status(401).json({error: 'E-mail ou senha inválidos.'});
        }
// Compara a senha digitada com o hash salvo no PostgreSQL 
        const isPasswordValid = await bcrypt.compare(password, user.password_hash);

        if (!isPasswordValid) {
          return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
        }
// Assina o token JWT com identidade e papel (role), expirando em 24 horas
        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role},
            JWT_SECRET,
            { expiresIn: '1d' }
        );

        // Define o cookie de sessão seguro no navegador:
        // - httpOnly: bloqueia leitura via JavaScript (proteção contra XSS)
        // - sameSite: 'lax' protege contra CSRF, bloqueando o envio de reqs sites externos maliciosos
        // - secure: exige HTTPS quando em produção (NODE_ENV === 'production')
        res.cookie('token', token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            maxAge: 24 * 60 * 60 * 1000, // 1 dia em milissegundos
        });

        return res.status(200).json({
            message: 'Login realizado com sucesso!',
            user: { id: user.id, name: user.name, email: user.email,role: user.role },
        });
        } catch (error) {
            console.error(error);
            return res.status(500).json({ error: 'Erro interno ao realizar login.' });
        }
});
router.post('/logout', (_req: Request, res: Response) => {
    res.clearCookie('token');
    return res.status(204).send();
});


export default router;
