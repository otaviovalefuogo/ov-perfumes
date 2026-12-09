import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../src/server';
import { pool } from '../src/db';

const adminAgent = request.agent(app);
const customerAgent = request.agent(app);

const suffix = Date.now();
const adminEmail = `admin.test.${suffix}@ovperfumes.com`;
const customerEmail = `cliente.test.${suffix}@ovperfumes.com`;
const password = 'SenhaForte123';

let createdPerfumeId: number;
let createdOrderId: number;

beforeAll(async () => {
  // 1. Registra Admin de teste e promove no banco
  const adminRes = await request(app).post('/api/auth/register').send({
    name: 'Admin Teste',
    email: adminEmail,
    password,
  });
  expect(adminRes.status).toBe(201);

  await pool.query("UPDATE users SET role = 'ADMIN' WHERE email = $1", [adminEmail]);

  const loginAdmin = await adminAgent.post('/api/auth/login').send({
    email: adminEmail,
    password,
  });
  expect(loginAdmin.status).toBe(200);

  // 2. Registra e loga Cliente comum de teste
  const custRes = await request(app).post('/api/auth/register').send({
    name: 'Cliente Teste',
    email: customerEmail,
    password,
  });
  expect(custRes.status).toBe(201);

  const loginCust = await customerAgent.post('/api/auth/login').send({
    email: customerEmail,
    password,
  });
  expect(loginCust.status).toBe(200);
});

afterAll(async () => {
  if (createdOrderId) {
    await pool.query('DELETE FROM order_items WHERE order_id = $1', [createdOrderId]);
    await pool.query('DELETE FROM orders WHERE id = $1', [createdOrderId]);
  }
  if (createdPerfumeId) {
    await pool.query('DELETE FROM perfumes WHERE id = $1', [createdPerfumeId]);
  }
  await pool.query('DELETE FROM users WHERE email IN ($1, $2)', [adminEmail, customerEmail]);
  await pool.end();
});

describe('API Ov.perfumes - Testes de Integração', () => {
  it('GET /api/health deve retornar 200 e status ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('POST /api/auth/login deve retornar 401 para credenciais inválidas', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: customerEmail,
      password: 'senha_errada',
    });
    expect(res.status).toBe(401);
  });

  it('POST /api/perfumes deve bloquear usuário não autenticado (401) e cliente comum (403)', async () => {
    const payload = {
      name: `Perfume Teste ${suffix}`,
      inspired_by: 'Inspiração Teste',
      gender: 'MASCULINO',
      volume_ml: 50,
      price_cents: 8990,
      stock: 2,
    };

    const unauthRes = await request(app).post('/api/perfumes').send(payload);
    expect(unauthRes.status).toBe(401);

    const forbiddenRes = await customerAgent.post('/api/perfumes').send(payload);
    expect(forbiddenRes.status).toBe(403);
  });

  it('POST /api/perfumes deve retornar 400 se faltar campo obrigatório', async () => {
    const res = await adminAgent.post('/api/perfumes').send({
      name: '',
      gender: 'INVALIDO',
    });
    expect(res.status).toBe(400);
  });

  it('POST e GET /api/perfumes devem cadastrar (201) e buscar o perfume (200 / 404)', async () => {
    const createRes = await adminAgent.post('/api/perfumes').send({
      name: `Perfume Teste ${suffix}`,
      inspired_by: 'Inspiração Teste',
      gender: 'MASCULINO',
      accords: ['Amadeirado', 'Cítrico'],
      volume_ml: 50,
      price_cents: 8990,
      stock: 2,
    });

    expect(createRes.status).toBe(201);
    createdPerfumeId = createRes.body.perfume.id;

    const getRes = await request(app).get(`/api/perfumes/${createdPerfumeId}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.perfume.stock).toBe(2);

    const notFoundRes = await request(app).get('/api/perfumes/99999999');
    expect(notFoundRes.status).toBe(404);
  });

  it('POST /api/orders deve retornar 409 Conflict quando quantidade excede estoque', async () => {
    const res = await customerAgent.post('/api/orders').send({
      items: [{ perfume_id: createdPerfumeId, quantity: 5 }],
      payment_method: 'PIX',
      delivery_method: 'RETIRADA',
    });
    expect(res.status).toBe(409);
  });

  it('POST /api/orders deve criar pedido (201) e descontar estoque corretamente', async () => {
    const res = await customerAgent.post('/api/orders').send({
      items: [{ perfume_id: createdPerfumeId, quantity: 1 }],
      payment_method: 'PIX',
      delivery_method: 'RETIRADA',
    });

    expect(res.status).toBe(201);
    createdOrderId = res.body.order.id;

    const checkPerfume = await request(app).get(`/api/perfumes/${createdPerfumeId}`);
    expect(checkPerfume.body.perfume.stock).toBe(1);
  });

  it('PATCH /api/orders/:id/status para CANCELED deve devolver estoque ao perfume (200)', async () => {
    const res = await adminAgent
      .patch(`/api/orders/${createdOrderId}/status`)
      .send({ status: 'CANCELED' });

    expect(res.status).toBe(200);

    const checkPerfume = await request(app).get(`/api/perfumes/${createdPerfumeId}`);
    expect(checkPerfume.body.perfume.stock).toBe(2);
  });
});