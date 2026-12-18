# 🫧 Orbix

<p align="center">
  <img src="assets/logo-orbix.svg" width="250">
</p>

<p align="center">
  Uma rede social inspirada na Web 2.0, criada para conexões mais intencionais e uma experiência digital mais tranquila.
</p>

<p align="center">
  <a href="https://sitomagus.github.io/orbix/index.html">
    🌐 Acessar Orbix
  </a>
</p>

<p align="center">
  <a href="https://github.com/sitomagus/orbix-relatorio#resumo-do-projeto">
    <img src="https://img.shields.io/badge/Ver%20Documentação-4EA8DE?style=for-the-badge">
  </a>
</p>

## 📌 Sobre o projeto

O **Orbix** é uma rede social desenvolvida para o projeto final da unidade curricular **Projeto de Desenvolvimento II (ADS6N26-1)** do curso de **Análise e Desenvolvimento de Sistemas**.

A proposta busca criar uma alternativa às redes sociais atuais, priorizando interações mais significativas, menor estímulo de engajamento e uma experiência visual inspirada na nostalgia da **Web 2.0**, **Frutiger Aero** e **Windows 7**.

---

## ✨ Funcionalidades

- Cadastro e login;
- Publicações, curtidas e comentários;
- Sistema de amizade;
- Chat privado;
- Feed limitado aos amigos;
- Interface responsiva.

---

## 🛠️ Tecnologias

- HTML5
- CSS3
- JavaScript ES6+
- Tailwind CSS
- 7.css
- Firebase

---

## 🎓 Projeto acadêmico

Desenvolvido para:

**Projeto de Desenvolvimento II (ADS6N26-1)**  
**Curso: Análise e Desenvolvimento de Sistemas**

---

<p align="center">
🫧 O brilho das antigas conexões em uma nova órbita.
</p>

---

## Backend gratuito sem cartão (Cloudflare Workers + D1)

Esta versão substitui o Firebase pelo adaptador local `orbix-client.js` conectado a uma API própria em `backend/` (Cloudflare Workers + D1), mantendo o site hospedado no **GitHub Pages** (`https://sitomagus.github.io/orbix/index.html`).

### Passos para colocar no ar (5 minutos)

1. Entre na pasta `backend/` e faça login na Cloudflare (não pede cartão para Workers + D1):
   ```bash
   cd backend
   npm install -g wrangler
   wrangler login
   ```
2. Crie o banco D1 e cole o `database_id` retornado em `backend/wrangler.toml`:
   ```bash
   wrangler d1 create orbix-db
   ```
3. Crie as tabelas no banco remoto:
   ```bash
   wrangler d1 execute orbix-db --remote --file=schema.sql
   ```
4. Defina o segredo de assinatura de sessão (`JWT_SECRET`) e faça deploy:
   ```bash
   wrangler secret put JWT_SECRET
   wrangler deploy
   ```
5. Copie a URL retornada (`https://orbix-api.SEU-SUBDOMINIO.workers.dev`) e cole em `ORBIX_API_URL` no topo do arquivo `orbix-client.js`.
6. Faça push dos arquivos atualizados (sem precisar apagar o GitHub Pages).

### Observações
- **Fotos de perfil / uploads:** funcionam direto no D1 (até ~600 KB por documento; o recorte em `home.html` já gera Data URL comprimido).
- **E-mail automático (reset de senha):** o modo gratuito sem servidor SMTP não dispara e-mails automáticos; a troca de senha dentro das Configurações funciona normalmente para usuários logados.
