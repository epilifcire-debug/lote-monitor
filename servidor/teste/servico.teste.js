// Testa o serviço com Supabase, Telegram e robô de mentira (regras de meta, variação, erros e comandos do app).
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const { criarServico } = require('../servidor');
const { criarEstado, avaliarMeta } = require('../lib/estado');
const { criarSb } = require('../lib/sb');
const { criarTelegram } = require('../lib/telegram');

const ALVO = { id: 'vumbora', nome: 'Bloco Vumbora', evento: 'X', lotes: ['L'], meta: 200 };
const res = (total, tg = 5000) => ({ alvo: ALVO, total, totalGeral: tg, detalhe: [{ lote: 'L', qtd: total, encontrado: true }], categorias: [], porEvento: [] });

(async () => {
  // regra da meta
  assert.deepStrictEqual(avaliarMeta(199, 200, {}), { disparar: false, alertado: false });
  assert.deepStrictEqual(avaliarMeta(200, 200, {}), { disparar: true, alertado: true });
  assert.deepStrictEqual(avaliarMeta(230, 200, { alertado: true, metaAvisada: 200 }), { disparar: false, alertado: true });
  assert.deepStrictEqual(avaliarMeta(230, 220, { alertado: true, metaAvisada: 200 }), { disparar: true, alertado: true }, 'meta alterada avisa de novo');
  assert.deepStrictEqual(avaliarMeta(150, 200, { alertado: true, metaAvisada: 200 }), { disparar: false, alertado: false });
  assert.deepStrictEqual(avaliarMeta(999, 0, {}), { disparar: false, alertado: false });

  let t = 1_800_000_000_000;
  const banco = { cfg: { id: 1, ativo: true, intervalo_min: 5, alvos: [ALVO], telegram_ativo: true, pedir_leitura_em: null, pedir_teste_em: null }, status: {}, leituras: [], alertas: [] };
  const sb = { config: async () => banco.cfg, status: async (c) => { Object.assign(banco.status, c); }, leituras: async (l) => { banco.leituras.push(...l); }, alerta: async (a) => { banco.alertas.push(a); }, limparAntigas: async () => {} };
  const msgs = []; const tg = { configurado: true, enviar: async (x) => { msgs.push(x); return true; } };
  let proximo = () => ({ resultados: [res(150)], modo: 'montado', ms: 9000, periodo: 'a à b' }); let chamadas = 0;
  const bot = { executar: async (c) => { chamadas++; assert.strictEqual(c.user, 'u'); return proximo(); } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-svc-'));
  const svc = criarServico({ bot, sb, tg, estado: criarEstado(dir), admin: { url: 'http://x', user: 'u', pass: 'p', year: '2026' }, agora: () => t });

  assert.strictEqual(await svc.passo(), 'leu', 'lê assim que sobe');
  assert.strictEqual(banco.leituras[0].total, 150); assert.strictEqual(banco.leituras[0].variacao, 0); assert.strictEqual(banco.leituras[0].total_geral, 5000);
  assert.strictEqual(banco.status.resultados[0].total, 150); assert.strictEqual(banco.status.modo, 'montado'); assert.ok(banco.status.online_em);
  assert.strictEqual(banco.status.erro, null); assert.strictEqual(banco.status.rodando, false);

  t += 60_000; assert.strictEqual(await svc.passo(), 'aguardando', 'respeita o intervalo'); assert.strictEqual(chamadas, 1);

  // "Ler agora" pelo app
  banco.cfg.pedir_leitura_em = 'qualquer-valor-novo'; proximo = () => ({ resultados: [res(180)], modo: 'rapido', ms: 300 });
  assert.strictEqual(await svc.passo(), 'leu'); assert.strictEqual(banco.leituras[1].variacao, 30);
  assert.strictEqual(await svc.passo(), 'aguardando', 'o mesmo pedido não repete');

  // meta atingida: 1 alerta + 1 Telegram, e não repete
  t += 5 * 60_000; proximo = () => ({ resultados: [res(205)], modo: 'rapido', ms: 300 });
  await svc.passo(); assert.strictEqual(banco.alertas.length, 1); assert.strictEqual(banco.alertas[0].total, 205); assert.ok(/META ATINGIDA/.test(msgs[0]));
  assert.strictEqual(banco.status.resultados[0].atingiu, true);
  t += 5 * 60_000; proximo = () => ({ resultados: [res(210)], modo: 'rapido', ms: 300 });
  await svc.passo(); assert.strictEqual(banco.alertas.length, 1, 'não repete o alerta'); assert.strictEqual(msgs.length, 1);


  // resumo diário + backup mensal (antes de apagar o histórico antigo)
  {
    const diarios = []; const apagou = []; const enviados = [];
    const sb2 = { ...sb, diario: async (l) => { diarios.push(...l); }, leiturasEntre: async () => [{ em: '2026-11-01T10:00:00.000Z', alvo_nome: 'Bloco, "V"', alvo_id: 'v', total: 10, variacao: 2, total_geral: 50, meta: 200 }], limparAntigas: async (x) => { apagou.push(x); } };
    const tg2 = { configurado: true, enviar: async () => true, enviarArquivo: async (n, c) => { enviados.push([n, c]); return true; } };
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-bk-'));
    let t2 = 1_800_000_000_000; let r2 = 100;
    const bot2 = { executar: async () => ({ resultados: [res(r2)], modo: 'rapido', ms: 300 }) };
    const svc3 = criarServico({ bot: bot2, sb: sb2, tg: tg2, estado: criarEstado(fs.mkdtempSync(path.join(os.tmpdir(), 'lm-e-'))), admin: { url: 'x', user: 'u', pass: 'p' }, pastaDados: pasta, agora: () => t2 });
    await svc3.passo();
    assert.strictEqual(diarios.length, 1); assert.strictEqual(diarios[0].total, 100); assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(diarios[0].dia));
    t2 += 60_000; await svc3.passo(); // aguardando -> manutenção (1ª vez faz o backup)
    const bks = fs.readdirSync(path.join(pasta, 'backups')); assert.strictEqual(bks.length, 1);
    const csv = fs.readFileSync(path.join(pasta, 'backups', bks[0]), 'utf8');
    assert.ok(csv.includes('em,evento,total_lotes') && csv.includes('"Bloco, ""V"""'));
    assert.strictEqual(enviados.length, 1); assert.ok(enviados[0][0].endsWith('.csv'));
    assert.strictEqual(apagou.length, 1);
    assert.ok(Date.parse(apagou[0]) <= t2 - 29 * 24 * 3600000, 'só apaga o que tem mais de 30 dias');
    t2 += 25 * 3600000; r2 = 120; await svc3.passo(); await svc3.passo();
    assert.strictEqual(fs.readdirSync(path.join(pasta, 'backups')).length, 1, 'backup só a cada 30 dias');
  }

  // serviço reinicia: lembra que já avisou (estado em disco)
  const svc2 = criarServico({ bot, sb, tg, estado: criarEstado(dir), admin: { url: 'http://x', user: 'u', pass: 'p' }, agora: () => t });
  await svc2.passo(); assert.strictEqual(banco.alertas.length, 1, 'reinício não reenvia alerta');

  // 3 erros seguidos => 1 aviso; ao voltar => aviso de recuperação
  proximo = () => { throw new Error('admin fora do ar'); };
  for (let i = 0; i < 4; i++) { t += 5 * 60_000; await svc2.passo(); }
  assert.strictEqual(banco.status.erro, 'admin fora do ar'); assert.strictEqual(msgs.filter((x) => /com erro/.test(x)).length, 1);
  assert.strictEqual(banco.status.resultados[0].total, 210, 'mantém os últimos números no app durante o erro');
  proximo = () => ({ resultados: [res(212)], modo: 'montado', ms: 9000 });
  t += 5 * 60_000; await svc2.passo(); assert.ok(/voltou/.test(msgs[msgs.length - 1])); assert.strictEqual(banco.status.erro, null);

  // erro só em um alvo: o outro é gravado normalmente
  const B = { id: 'camarote', nome: 'Camarote', evento: 'Y', lotes: ['A'], meta: 300 };
  banco.cfg.alvos = [ALVO, B]; const n = banco.leituras.length;
  proximo = () => ({ resultados: [res(213), { alvo: B, erro: 'Nenhum lote encontrado' }], modo: 'rapido', ms: 1 });
  t += 5 * 60_000; await svc2.passo();
  assert.strictEqual(banco.leituras.length, n + 1); assert.ok(/Camarote: Nenhum lote/.test(banco.status.erro)); assert.strictEqual(banco.status.resultados[1].erro, 'Nenhum lote encontrado');

  // pausado: não lê; teste de Telegram pelo app; Telegram desligado no app não envia
  banco.cfg.ativo = false; const c0 = chamadas; t += 10 * 60_000;
  assert.strictEqual(await svc2.passo(), 'pausado'); assert.strictEqual(chamadas, c0); assert.strictEqual(banco.status.proxima_em, null);
  banco.cfg.pedir_teste_em = 'novo'; await svc2.passo(); assert.ok(/Teste/.test(msgs[msgs.length - 1]));
  banco.cfg.ativo = true; banco.cfg.telegram_ativo = false; banco.cfg.alvos = [{ ...ALVO, meta: 100 }]; const q = msgs.length;
  proximo = () => ({ resultados: [{ ...res(214), alvo: banco.cfg.alvos[0] }], modo: 'rapido', ms: 1 });
  await svc2.passo(); assert.strictEqual(banco.alertas.length, 2, 'meta nova gera alerta no app'); assert.strictEqual(msgs.length, q, 'Telegram desligado no app');


  // relatório do fim do dia: vendas por área de cada evento (lê o HTML, guarda o fechamento e envia 1 mensagem por evento)
  {
    const { parseRelatorio } = require('../lib/relatorio');
    const { criarFechamento, textosRelatorio } = require('../lib/fechamento');
    const linha = (n, q) => `<tr><td>${n}</td><td>1,00</td><td>${q}</td><td>0,00</td></tr>`;
    const pag = (a, b) => `<html><body><h3>Vendas por Evento com Cortesias</h3>
      <div class="panel"><table><thead><tr><th>Lote</th><th>Vl</th><th>Qtd</th><th>Total</th></tr></thead><tbody>${linha('ARENA MEIA', a)}${linha('ARENA SOLIDARIA', b)}<tr><td colspan="2">Subtotal (INGRESSO ):</td><td>${a + b}</td><td>0</td></tr></tbody></table><div><span>Total Evento PAGGODIN :</span><span>Qtd: ${a + b}</span></div></div>
      <div class="panel"><table><thead><tr><th>Lote</th><th>Vl</th><th>Qtd</th><th>Total</th></tr></thead><tbody>${linha('PISTA', 7)}</tbody></table><div><span>Total Evento OUTRO :</span><span>Qtd: 7</span></div></div>
      <div><span>Total Geral:</span><span>Qtd: ${a + b + 7}</span></div></body></html>`;
    const rel = parseRelatorio(pag(100, 50));
    assert.deepStrictEqual(rel.areasPorEvento.map((e) => e.nome), ['PAGGODIN', 'OUTRO']);
    assert.deepStrictEqual(rel.areasPorEvento[0].lotes, [{ nome: 'ARENA MEIA', qtd: 100 }, { nome: 'ARENA SOLIDARIA', qtd: 50 }]);
    const dirF = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-fech-'));
    const fech = criarFechamento(dirF);
    const R = (a, b) => [{ alvo: { id: 'pg' }, areas: parseRelatorio(pag(a, b)).areasPorEvento.map((e) => ({ evento: e.nome, lotes: e.lotes })) }];
    fech.registrar('2026-12-06', R(100, 50)); fech.registrar('2026-12-07', R(110, 55)); fech.registrar('2026-12-07', R(110, 55));
    const v = fech.vendasDoDia('2026-12-07');
    assert.strictEqual(v.baseDia, '2026-12-06');
    const txt = textosRelatorio(v, '2026-12-07');
    assert.strictEqual(txt.length, 2, 'uma mensagem por evento');
    assert.ok(/PAGGODIN/.test(txt[0]) && /ARENA MEIA: \+10/.test(txt[0]) && /ARENA SOLIDARIA: \+5/.test(txt[0]) && /Total do dia: \+15/.test(txt[0]), txt[0]);
    assert.ok(/Sem vendas/.test(txt[1]));
    // o mesmo evento em dois alvos não duplica as linhas nem o total
    fech.registrar('2026-12-06', [{ alvo: { id: 'outro' }, areas: R(100, 50)[0].areas }]); fech.registrar('2026-12-07', [{ alvo: { id: 'outro' }, areas: R(110, 55)[0].areas }]);
    const t2 = textosRelatorio(fech.vendasDoDia('2026-12-07'), '2026-12-07').find((x) => /PAGGODIN/.test(x));
    assert.strictEqual((t2.match(/ARENA MEIA/g) || []).length, 1, t2); assert.ok(/Total do dia: \+15/.test(t2), t2);

    // o serviço manda no horário, uma vez por dia, e também quando existe data/enviar-relatorio
    process.env.RELATORIO_HORA = '23:55'; process.env.TZ_TESTE = '';
    const m2 = []; const tg2 = { configurado: true, enviar: async (x) => { m2.push(x); return true; } };
    const c0 = new Date('2026-12-07T12:00:00Z').getTime(); let tt = c0;
    const bd = { cfg: { id: 1, ativo: true, intervalo_seg: 30, alvos: [ALVO], telegram_ativo: true }, status: {} };
    const sb2 = { config: async () => bd.cfg, status: async () => {}, leituras: async () => {}, alerta: async () => {}, limparAntigas: async () => {} };
    let n = 0; const bot2 = { executar: async () => { n++; return { resultados: [{ alvo: ALVO, total: 1, totalGeral: 1, detalhe: [], categorias: [], porEvento: [], areas: R(110 + n, 55)[0].areas }], modo: 'rapido', ms: 1 }; } };
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-rel-'));
    fs.writeFileSync(path.join(pasta, 'fechamento.json'), JSON.stringify({ '2026-12-06': { inicio: {}, fim: { vumbora: { 'PAGGODIN\u0001ARENA MEIA': 100, 'PAGGODIN\u0001ARENA SOLIDARIA': 50, 'OUTRO\u0001PISTA': 7 } } } }));
    const sv = criarServico({ bot: bot2, sb: sb2, tg: tg2, estado: criarEstado(pasta), pastaDados: pasta, fechamento: criarFechamento(pasta), admin: { url: 'x', user: 'u', pass: 'p', year: '2026' }, agora: () => tt });
    await sv.passo(); assert.strictEqual(m2.length, 0, 'meio-dia não envia');
    tt = new Date('2026-12-08T02:56:00Z').getTime(); // 23:56 em Maceió (UTC-3) do dia 07
    await sv.passo(); assert.strictEqual(m2.length, 2, 'no horário envia uma mensagem por evento'); assert.ok(/ARENA MEIA: \+11/.test(m2[0]));
    tt += 60000; await sv.passo(); assert.strictEqual(m2.length, 2, 'só uma vez por dia');
    fs.writeFileSync(path.join(pasta, 'enviar-relatorio'), ''); await sv.passo(); assert.strictEqual(m2.length, 4, 'gatilho manual envia agora'); assert.ok(!fs.existsSync(path.join(pasta, 'enviar-relatorio')));
  }

  // clientes reais (sb e telegram) contra servidores HTTP de mentira
  const pedidos = [];
  const srv = http.createServer((req, r) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    pedidos.push({ m: req.method, u: req.url, h: req.headers, b });
    if (req.url.startsWith('/rest/v1/lm_config')) { r.writeHead(200, { 'Content-Type': 'application/json' }); return r.end(JSON.stringify([{ id: 1, ativo: true }])); }
    if (req.url.includes('quebra')) { r.writeHead(401); return r.end('{"message":"nao"}'); }
    r.writeHead(req.url.startsWith('/bot') ? 200 : 204); r.end(req.url.startsWith('/bot') ? '{"ok":true}' : '');
  }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const real = criarSb({ url: base + '/', key: 'CHAVE' });
  assert.deepStrictEqual(await real.config(), { id: 1, ativo: true });
  await real.status({ rodando: true }); await real.leituras([{ total: 1 }]); await real.alerta({ total: 1 }); await real.limparAntigas('2026-01-01T00:00:00.000Z');
  assert.deepStrictEqual(pedidos.map((p) => `${p.m} ${p.u.split('?')[0]}`), ['GET /rest/v1/lm_config', 'PATCH /rest/v1/lm_status', 'POST /rest/v1/lm_leituras', 'POST /rest/v1/lm_alertas', 'DELETE /rest/v1/lm_leituras']);
  assert.ok(pedidos.every((p) => p.h.apikey === 'CHAVE' && p.h.authorization === undefined)); // chave nova (sb_secret_...) não vai em Authorization;
  assert.strictEqual(pedidos[1].u, '/rest/v1/lm_status?id=eq.1');
  { const n = pedidos.length; await criarSb({ url: base + '/', key: 'eyJabc.def.ghi' }).config(); const u = pedidos[n]; assert.ok(u.h.apikey === 'eyJabc.def.ghi' && u.h.authorization === 'Bearer eyJabc.def.ghi'); } // chave JWT antiga leva Bearer
  const tgReal = criarTelegram({ token: 'TK', chatId: '42', api: base });
  assert.strictEqual(await tgReal.enviar('oi'), true); const ult = pedidos[pedidos.length - 1];
  assert.strictEqual(ult.u, '/botTK/sendMessage'); assert.deepStrictEqual(JSON.parse(ult.b).chat_id, '42');
  assert.strictEqual(await criarTelegram({}).enviar('x'), false);
  srv.close();
  console.log('servico ok');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
