"use strict";
// Painel administrativo. Toda a proteção fica no Worker: esta página só guarda o token
// de sessão no sessionStorage (some ao fechar a aba) e o manda no cabeçalho Authorization.
// Dados vindos da API são sempre inseridos com textContent, nunca como HTML.

const API = location.hostname === "localhost" || location.hostname === "127.0.0.1"
  ? "http://localhost:8787"
  : "https://lucaspatcher.lucasleal.workers.dev";

const $ = (s) => document.querySelector(s);
const CHAVE_TOKEN = "adm-token";
const nomes = {}; // id -> nome amigável (patches.json + campanhas.json)
let pagina = 1;
let totalPaginas = 1;
let pedido = 0; // descarta respostas fora de ordem
let aparelho = ""; // filtro "mesmo aparelho" (início do hash anônimo do navegador)

const reais = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (n) => Number(n).toLocaleString("pt-BR");
const dataHora = (ms) => new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const STATUS = { approved: "Paga", pending: "Pendente", expired: "Expirada", cancelled: "Cancelada", rejected: "Recusada" };
const TIPO = { download: "Download", doacao: "Doação" };

const token = {
  ler: () => { try { return sessionStorage.getItem(CHAVE_TOKEN); } catch { return null; } },
  gravar: (t) => { try { sessionStorage.setItem(CHAVE_TOKEN, t); } catch {} },
  apagar: () => { try { sessionStorage.removeItem(CHAVE_TOKEN); } catch {} },
};

class ErroSessao extends Error {}

async function api(caminho, opcoes = {}) {
  const headers = {};
  const t = token.ler();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (opcoes.body) headers["Content-Type"] = "application/json";
  const resp = await fetch(API + caminho, { ...opcoes, headers, cache: "no-store", credentials: "omit" });
  const dados = await resp.json().catch(() => ({}));
  if (resp.status === 401 && caminho !== "/api/admin/login") {
    token.apagar();
    mostrarLogin(dados.erro);
    throw new ErroSessao(dados.erro);
  }
  if (!resp.ok) throw new Error(dados.erro || "Falha de comunicação. Tente de novo.");
  return dados;
}

function el(tag, texto, classe) {
  const e = document.createElement(tag);
  if (texto != null) e.textContent = texto;
  if (classe) e.className = classe;
  return e;
}

// ---------------------------------------------------------------------------
// Telas

function mostrarLogin(msg = "") {
  $("#painel").hidden = true;
  $("#form-senha").hidden = true;
  $("#sessao").hidden = true;
  $("#form-login").hidden = false;
  $("#login-erro").textContent = msg;
  $("#login-senha").value = "";
  $("#login-usuario").focus();
}

async function mostrarPainel(usuario) {
  $("#form-login").hidden = true;
  $("#form-senha").hidden = true;
  $("#sessao").hidden = false;
  $("#usuario-atual").textContent = usuario;
  $("#senha-usuario").value = usuario;
  $("#painel").hidden = false;
  await Promise.all([carregarResumo(), carregarTransacoes()]);
}

$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const botao = ev.submitter || $("#form-login button");
  botao.disabled = true;
  $("#login-erro").textContent = "";
  try {
    const r = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ usuario: $("#login-usuario").value, senha: $("#login-senha").value }),
    });
    token.gravar(r.token);
    $("#login-senha").value = "";
    await mostrarPainel(r.usuario);
  } catch (e) {
    $("#login-erro").textContent = e.message;
  } finally {
    botao.disabled = false;
  }
});

$("#btn-sair").addEventListener("click", async () => {
  try { await api("/api/admin/sair", { method: "POST" }); } catch {}
  token.apagar();
  mostrarLogin("Você saiu.");
});

$("#btn-senha").addEventListener("click", () => {
  $("#painel").hidden = true;
  $("#form-senha").hidden = false;
  $("#senha-msg").textContent = "";
  $("#senha-msg").className = "erro";
  $("#senha-atual").focus();
});
$("#btn-senha-cancelar").addEventListener("click", () => {
  $("#form-senha").reset();
  $("#form-senha").hidden = true;
  $("#painel").hidden = false;
});
$("#form-senha").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const msg = $("#senha-msg");
  msg.className = "erro";
  if ($("#senha-nova").value !== $("#senha-nova2").value) {
    msg.textContent = "As duas senhas novas não são iguais.";
    return;
  }
  try {
    await api("/api/admin/senha", {
      method: "POST",
      body: JSON.stringify({ senha_atual: $("#senha-atual").value, senha_nova: $("#senha-nova").value }),
    });
    $("#form-senha").reset();
    msg.className = "erro ok";
    msg.textContent = "Senha trocada. As outras sessões abertas foram encerradas.";
  } catch (e) {
    if (!(e instanceof ErroSessao)) msg.textContent = e.message;
  }
});

// ---------------------------------------------------------------------------
// Resumo e ranking

async function carregarResumo() {
  try {
    const r = await api("/api/admin/resumo");
    const c = r.cards;
    const pct = (n) => (c.total ? ` (${Math.round((n / c.total) * 100)}%)` : "");
    $("#c-total").textContent = num(c.total);
    $("#c-total-sub").textContent = "Pix gerados (downloads e doações)";
    $("#c-pagas").textContent = num(c.pagas);
    $("#c-pagas-sub").textContent = `${reais(c.recebido_centavos)} recebidos${pct(c.pagas)}`;
    $("#c-nao").textContent = num(c.nao_pagas);
    $("#c-nao-sub").textContent = `${num(c.pendentes)} ainda dentro da validade${pct(c.nao_pagas)}`;
    $("#c-apar").textContent = num(r.aparelhos.pagantes);
    $("#c-apar-sub").textContent = `${num(r.aparelhos.recorrentes)} ${r.aparelhos.recorrentes === 1 ? "pagou" : "pagaram"} mais de uma vez`;
    $("#saldo").textContent = `Saldo de cortesia atual: ${reais(r.saldo_centavos)}`;

    const tbody = $("#ranking");
    tbody.replaceChildren();
    r.ranking.forEach((l, i) => {
      const tr = document.createElement("tr");
      const nome = el("td", nomes[l.patch] || l.patch);
      if (nomes[l.patch]) nome.append(el("code", l.patch));
      tr.append(el("td", `${i + 1}º`), nome, el("td", num(l.pagos), "num"), el("td", num(l.cortesia), "num"), el("td", num(l.total), "num"));
      tbody.append(tr);
    });
    if (!r.ranking.length) {
      const tr = document.createElement("tr");
      const td = el("td", "Nenhum download ainda.");
      td.colSpan = 5;
      tr.append(td);
      tbody.append(tr);
    }

    const sel = $("#f-patch");
    const escolhido = sel.value;
    sel.replaceChildren(el("option", "Todos os patches"));
    sel.firstChild.value = "";
    for (const id of r.patches) {
      const o = el("option", nomes[id] ? `${nomes[id]} (${id})` : id);
      o.value = id;
      sel.append(o);
    }
    sel.value = escolhido;
  } catch (e) {
    if (!(e instanceof ErroSessao)) $("#c-total-sub").textContent = e.message;
  }
}

// ---------------------------------------------------------------------------
// Transações

// Datas do filtro são do fuso do navegador; "até" inclui o dia inteiro.
function msDoDia(valor, somarDia) {
  if (!valor) return null;
  const [a, m, d] = valor.split("-").map(Number);
  return new Date(a, m - 1, d + (somarDia ? 1 : 0)).getTime();
}

async function carregarTransacoes() {
  const meu = ++pedido;
  const q = new URLSearchParams({ pagina: String(pagina) });
  const busca = $("#f-busca").value.trim();
  if (busca) q.set("busca", busca);
  if (aparelho) q.set("aparelho", aparelho);
  for (const [campo, sel] of [["status", "#f-status"], ["tipo", "#f-tipo"], ["patch", "#f-patch"]]) {
    if ($(sel).value) q.set(campo, $(sel).value);
  }
  const de = msDoDia($("#f-de").value, false);
  const ate = msDoDia($("#f-ate").value, true);
  if (de != null) q.set("de", String(de));
  if (ate != null) q.set("ate", String(ate));

  $("#t-info").textContent = "Carregando…";
  try {
    const r = await api(`/api/admin/transacoes?${q}`);
    if (meu !== pedido) return;
    totalPaginas = Math.max(1, Math.ceil(r.total / r.por_pagina));
    $("#t-info").textContent = `${num(r.total)} transações encontradas · ${num(r.pagas)} pagas · ${num(r.total - r.pagas)} não pagas · ${reais(r.pago_centavos)} recebidos`;
    $("#t-pagina").textContent = `Página ${r.pagina} de ${totalPaginas}`;
    $("#btn-anterior").disabled = r.pagina <= 1;
    $("#btn-proxima").disabled = r.pagina >= totalPaginas;

    const tbody = $("#t-linhas");
    tbody.replaceChildren();
    for (const t of r.transacoes) {
      const tr = document.createElement("tr");
      const alvo = el("td", nomes[t.patch] || t.patch);
      if (nomes[t.patch]) alvo.append(el("code", t.patch));
      const st = el("td");
      st.append(el("span", STATUS[t.status] || t.status, `st st-${t.status}`));
      const ap = el("td");
      if (t.aparelho) {
        const b = el("button", t.aparelho.slice(0, 8), "adm-aparelho");
        b.type = "button";
        b.title = "Ver todas as transações deste aparelho";
        b.append(el("small", `${num(t.aparelho_pix)} Pix · ${num(t.aparelho_pagos)} pagos`));
        b.addEventListener("click", () => filtrarAparelho(t.aparelho));
        ap.append(b);
      } else {
        ap.append(el("span", "–", "adm-sem"));
        ap.title = "Pix sem identificador de aparelho";
      }
      const ids = el("td");
      ids.append(el("code", t.id), el("code", `MP: ${t.mp_id ?? "–"}`));
      tr.append(el("td", dataHora(t.criado_em), "data"), alvo, el("td", TIPO[t.tipo] || t.tipo), el("td", reais(t.valor_centavos), "num"), st, ap, ids);
      tbody.append(tr);
    }
    if (!r.transacoes.length) {
      const tr = document.createElement("tr");
      const td = el("td", "Nenhuma transação com esses filtros.");
      td.colSpan = 7;
      tr.append(td);
      tbody.append(tr);
    }
  } catch (e) {
    if (meu === pedido && !(e instanceof ErroSessao)) $("#t-info").textContent = e.message;
  }
}

function filtrarAparelho(id) {
  aparelho = id;
  const chip = $("#f-aparelho");
  chip.textContent = id ? `Aparelho ${id.slice(0, 8)} ✕` : "";
  chip.hidden = !id;
  filtrar();
}
$("#f-aparelho").addEventListener("click", () => filtrarAparelho(""));

function filtrar() {
  pagina = 1;
  carregarTransacoes();
}

let espera;
$("#f-busca").addEventListener("input", () => {
  clearTimeout(espera);
  espera = setTimeout(filtrar, 350);
});
for (const s of ["#f-status", "#f-tipo", "#f-patch", "#f-de", "#f-ate"]) $(s).addEventListener("change", filtrar);
$("#filtros").addEventListener("submit", (ev) => { ev.preventDefault(); filtrar(); });
$("#btn-limpar").addEventListener("click", () => { $("#filtros").reset(); filtrarAparelho(""); });
$("#btn-anterior").addEventListener("click", () => { if (pagina > 1) { pagina--; carregarTransacoes(); } });
$("#btn-proxima").addEventListener("click", () => { if (pagina < totalPaginas) { pagina++; carregarTransacoes(); } });
$("#btn-atualizar").addEventListener("click", () => { carregarResumo(); carregarTransacoes(); });

// ---------------------------------------------------------------------------
// Início

async function carregarNomes() {
  const ler = (arq) => fetch(arq, { cache: "no-cache" }).then((r) => r.json()).catch(() => []);
  const [patches, campanhas] = await Promise.all([ler("../patches.json"), ler("../campanhas.json")]);
  for (const item of [...campanhas, ...patches]) if (item?.id && item?.nome) nomes[item.id] = item.nome;
}

(async () => {
  await carregarNomes();
  if (!token.ler()) return mostrarLogin();
  try {
    const eu = await api("/api/admin/eu");
    await mostrarPainel(eu.usuario);
  } catch (e) {
    if (!(e instanceof ErroSessao)) mostrarLogin(e.message);
  }
})();
