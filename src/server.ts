import 'dotenv/config';
import express, {Request,Response,NextFunction} from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { pool } from './db';
import authRoutes from './routes/auth.routes';
import perfumesRoutes from './routes/perfumes.routes';
import ordersRoutes from './routes/orders.routes';

const app= express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '5mb' }));// transforma o texto JSON recebido em um objeto JavaScript 
app.use(cookieParser());//token JWT para req.cookies,validar a sessão sem expor o token no JavaScript do frontend.
app.use(express.static(path.join(__dirname,'../public')));// Express serve as páginas estaticas do frontend

// health check,valida se a aplicação Node e o banco PostgreSQL estão respondendo
app.get('/api/health', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await pool.query('SELECT NOW()');
    res.status(200).json({
      status: 'ok',
      database_time: result.rows[0].now,
    });
  } catch (error) {
    next(error);
  }
});
app.use('/api/auth', authRoutes);// Cadastro, login, logout e sessão atual
app.use('/api/perfumes', perfumesRoutes);// CRUD do catálogo de perfumes
app.use('/api/orders', ordersRoutes);// Criação e gestão de pedidos com controle de estoque
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});
export { app };

if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Servidor Ov.perfumes rodando em http://localhost:${PORT}`);
  });
}