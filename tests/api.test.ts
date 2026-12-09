// Importa as funções de estruturação e asserção do Vitest (test runner)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
// Importa o Supertest para disparar requisições HTTP simuladas direto na instância do Express
import request from 'supertest';
import { app } from '../src/server';
import { pool } from '../src/db';

// request.agent(app) funciona como uma aba de navegador isolada:
// ele armazena automaticamente os cookies HttpOnly recebidos no login e os envia nas próximas requisições
const adminAgent = request.agent(app);
const customerAgent = request.agent(app);

// Sufixo único com timestamp para evitar colisão de e-mails/nomes caso o teste rode várias vezes
const suffix = Date.now();
const adminEmail = `admin.test.${suffix}@ovperfumes.com`;
const customerEmail = `cliente.test.${suffix}@ovperfumes.com`;
const password = 'SenhaForte123';

// Guarda os IDs criados durante o teste para validar consulta, compra, cancelamento e limpeza final
let createdPerfumeId: number;
let createdOrderId: number;


// (Roda 1 vez antes de todos os testes): Prepara massa de dados e sessões
beforeAll(async () => {
  // 1. Cria usuário Admin via API, promove no banco e autentica no adminAgent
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

  // 2. Cria usuário Cliente comum e autentica no customerAgent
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

//(Roda 1 vez ao final): Limpa o banco e encerra o Pool de conexões
afterAll(async () => {
  // Respeita a ordem das chaves estrangeiras (order_items -> orders -> perfumes -> users)
  if (createdOrderId) {
    await pool.query('DELETE FROM order_items WHERE order_id = $1', [createdOrderId]);
    await pool.query('DELETE FROM orders WHERE id = $1', [createdOrderId]);
  }
  if (createdPerfumeId) {
    await pool.query('DELETE FROM perfumes WHERE id = $1', [createdPerfumeId]);
  }
  await pool.query('DELETE FROM users WHERE email IN ($1, $2)', [adminEmail, customerEmail]);

  // Fecha o Pool do PostgreSQL para o processo do Vitest encerrar sem ficar pendurado
  await pool.end();
});


// SUÍTE DE TESTES DE INTEGRAÇÃO (8 cenários cobrindo CRUD, Auth e Estoque)
describe('API Ov.perfumes - Testes de Integração', () => {
  // 1. Infraestrutura e banco online
  it('GET /api/health deve retornar 200 e status ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  // 2. Falha de autenticação com senha incorreta (HTTP 401)
  it('POST /api/auth/login deve retornar 401 para credenciais inválidas', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: customerEmail,
      password: 'senha_errada',
    });
    expect(res.status).toBe(401);
  });

  // 3. Controle de acesso baseado em papéis: anônimo (401) vs cliente comum (403)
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

  // 4. Validação de dados inválidos no servidor (HTTP 400)
  it('POST /api/perfumes deve retornar 400 se faltar campo obrigatório', async () => {
    const res = await adminAgent.post('/api/perfumes').send({
      name: '',
      gender: 'INVALIDO',
    });
    expect(res.status).toBe(400);
  });

  // 5. Criação (201), leitura de recurso existente (200) e inexistente (404)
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

  // 6. Regra de negócio de estoque insuficiente (HTTP 409 Conflict)
  it('POST /api/orders deve retornar 409 Conflict quando quantidade excede estoque', async () => {
    const res = await customerAgent.post('/api/orders').send({
      items: [{ perfume_id: createdPerfumeId, quantity: 5 }], // Estoque é 2, tenta comprar 5
      payment_method: 'PIX',
      delivery_method: 'RETIRADA',
    });
    expect(res.status).toBe(409);
  });

  // 7. Checkout bem-sucedido (201) e desconto automático de 1 unidade no estoque (2 -> 1)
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

  // 8. Cancelamento pelo Admin (200) e estorno automático da unidade ao estoque (1 -> 2)
  it('PATCH /api/orders/:id/status para CANCELED deve devolver estoque ao perfume (200)', async () => {
    const res = await adminAgent
      .patch(`/api/orders/${createdOrderId}/status`)
      .send({ status: 'CANCELED' });

    expect(res.status).toBe(200);

    const checkPerfume = await request(app).get(`/api/perfumes/${createdPerfumeId}`);
    expect(checkPerfume.body.perfume.stock).toBe(2);
  });
});