import { Pool } from "pg"; 
import dotenv from 'dotenv';

dotenv.config();

// Cria e exporta a instância única do Pool de conexões usada por todas as rotas da API
export const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }// Habilita comunicação criptografada (TLS/SSL)
});