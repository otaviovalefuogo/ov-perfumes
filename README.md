# Ov.perfumes — Sistema de Catálogo e Pedidos para Perfumaria Contratipo

Aplicação web full-stack desenvolvida para a gestão de catálogo, controle transacional de estoque e recebimento de pedidos da **Ov.perfumes** (perfumaria de contratipos).

* **URL da Aplicação (HTTPS):** `https://ov-perfumes.onrender.com`
* **Autor:** Otávio Campos Valefuogo

---

## 1. Arquitetura e Tecnologias

* **Backend:** Node.js, TypeScript e Express.
* **Banco de Dados:** PostgreSQL (hospedado no Supabase) via driver nativo `pg` (Connection Pool).
* **Autenticação e Segurança:** Senhas armazenadas com hash `bcrypt`, autenticação via JWT assinado e trafegado em cookie `HttpOnly`, controle de acesso baseado em papéis (`CUSTOMER` e `ADMIN`) e consultas SQL 100% parametrizadas (`$1, $2...`) contra SQL Injection.
* **Frontend:** HTML5, Tailwind CSS e JavaScript (Vanilla Fetch API) servido estaticamente pelo Express (`public/`).
* **Testes e Infraestrutura:** Vitest, Supertest e Docker (`Dockerfile` + `docker-compose.yml`).

---

## 2. Modelagem do Banco de Dados

O sistema utiliza 4 tabelas relacionais normalizadas (`sql/init.sql`):

* `users`: Armazena `id`, `name`, `email` (único), `password_hash`, `role` (`CUSTOMER` ou `ADMIN`) e `created_at`.
* `perfumes`: Armazena `id`, `name`, `inspired_by`, `gender` (`MASCULINO`, `FEMININO`, `COMPARTILHAVEL`), `accords` (`TEXT[]`), `volume_ml` (`50` ou `100`), `price_cents`, `stock`, `image_url` e `created_at`.
* `orders`: Armazena `id`, `user_id` (FK), `status` (`PENDING`, `PAID`, `DELIVERED`, `CANCELED`), `payment_method` (`PIX`, `NA_ENTREGA`), `delivery_method` (`RETIRADA`, `ENTREGA_LOCAL`, `CORREIOS`), `delivery_address`, `total_cents` e `created_at`.
* `order_items`: Tabela associativa (`order_id`, `perfume_id`, `quantity`, `unit_price_cents`), preservando o preço histórico praticado no momento da compra.

---

## 3. Documentação da API REST

### Saúde do Sistema
| Método | Rota | Acesso | Descrição | Códigos HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Público | Verifica disponibilidade da API e conexão com PostgreSQL | `200`, `500` |

### Autenticação (`/api/auth`)
| Método | Rota | Acesso | Descrição | Códigos HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Público | Cadastra novo cliente (`role = CUSTOMER`) | `201`, `400`, `409` |
| `POST` | `/api/auth/login` | Público | Autentica usuário e define cookie `HttpOnly` com JWT | `200`, `400`, `401` |
| `POST` | `/api/auth/logout` | Autenticado | Limpa o cookie de sessão | `200` |
| `GET` | `/api/auth/me` | Autenticado | Retorna os dados do usuário logado | `200`, `401` |

### Catálogo de Perfumes (`/api/perfumes`)
| Método | Rota | Acesso | Descrição | Códigos HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/perfumes` | Público | Lista perfumes com filtros (`?gender=`, `?volume_ml=`, `?search=`) | `200` |
| `GET` | `/api/perfumes/:id` | Público | Detalhes de um perfume específico | `200`, `400`, `404` |
| `POST` | `/api/perfumes` | Admin | Cadastra novo perfume no catálogo | `201`, `400`, `401`, `403` |
| `PATCH` | `/api/perfumes/:id` | Admin | Atualiza preço, estoque ou dados do perfume | `200`, `400`, `401`, `403`, `404` |
| `DELETE` | `/api/perfumes/:id` | Admin | Remove perfume do catálogo | `204`, `400`, `401`, `403`, `404` |

### Pedidos e Controle de Estoque (`/api/orders`)
| Método | Rota | Acesso | Descrição | Códigos HTTP |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/orders` | Autenticado | Cria pedido com transação SQL (`BEGIN`/`FOR UPDATE`/`COMMIT`) e baixa estoque | `201`, `400`, `401`, `404`, `409` |
| `GET` | `/api/orders` | Autenticado | Lista pedidos do próprio cliente ou todos os pedidos (se Admin) | `200`, `401` |
| `PATCH` | `/api/orders/:id/status` | Admin | Atualiza status do pedido e estorna estoque automaticamente se `CANCELED` | `200`, `400`, `401`, `403`, `404` |

---

## 4. Como Executar Localmente ou via Docker

### Execução Local
```bash
# 1. Instalar dependências
npm install

# 2. Configurar variáveis de ambiente (.env)
cp .env.example .env

# 3. Rodar em modo desenvolvimento
npm run dev

# 4. Executar testes automatizados de integração
npm test