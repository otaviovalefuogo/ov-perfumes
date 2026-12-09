import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthPayload {
  id: number;
  role: 'CUSTOMER' | 'ADMIN';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

// Middleware 1: Autenticação (Verifica SE o usuário está logado)
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.token;

  if (!token) {
    return res.status(401).json({ error: 'Não autenticado' });
  }

  try {
    // Valida a assinatura criptográfica e a expiração do token usando a chave secreta
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as AuthPayload;

    req.user = decoded;

    return next();
  } catch (error) {
    return res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}
// Middleware 2: Autorização
export function requireAdmin (req: Request, res: Response, next: NextFunction){
    if (!req.user || req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Acesso restrito a administradores' });
   }
   return next();
}