// Guarda o último valor do dia de cada lote (área) de cada evento, para o relatório de fim de dia. Fica em data/fechamento.json.
const fs = require('fs');
const path = require('path');
const DIAS_GUARDADOS = 10;

function criarFechamento(dir) {
  const arq = path.join(dir, 'fechamento.json');
  let d = {}; try { d = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch {}
  const salvar = () => { try { fs.writeFileSync(arq, JSON.stringify(d)); } catch {} };
  const mapa = (areas) => { const o = {}; for (const a of areas || []) for (const l of a.lotes) o[`${a.evento}\u0001${l.nome}`] = (o[`${a.evento}\u0001${l.nome}`] || 0) + l.qtd; return o; };
  return {
    // chamado a cada leitura boa: o 1º valor do dia vira "inicio"; o mais recente vira "fim"
    registrar(dia, resultados) {
      const dd = d[dia] || (d[dia] = { inicio: {}, fim: {} });
      for (const r of resultados) {
        if (r.erro || !r.areas?.length) continue;
        const m = mapa(r.areas);
        if (!dd.inicio[r.alvo.id]) dd.inicio[r.alvo.id] = m;
        dd.fim[r.alvo.id] = m;
      }
      for (const k of Object.keys(d).sort().slice(0, -DIAS_GUARDADOS)) delete d[k];
      salvar();
    },
    // vendas do dia por evento e área: fim de hoje menos fim do último dia anterior (ou, sem ele, o 1º valor de hoje)
    vendasDoDia(dia) {
      const hoje = d[dia]; if (!hoje) return null;
      const antes = Object.keys(d).filter((k) => k < dia).sort().pop();
      const base = antes ? d[antes].fim : hoje.inicio;
      // um evento pode estar em mais de um alvo (ex.: cadastrado sozinho e também somado em outro): cada lote conta uma vez só
      const porEvento = new Map();
      for (const id of Object.keys(hoje.fim)) for (const [chave, qtd] of Object.entries(hoje.fim[id])) {
        const [evento, lote] = chave.split('\u0001');
        const dif = qtd - ((base[id] || {})[chave] || 0);
        if (!porEvento.has(evento)) porEvento.set(evento, new Map());
        const lotes = porEvento.get(evento);
        if (!lotes.has(lote) || Math.abs(dif) > Math.abs(lotes.get(lote))) lotes.set(lote, dif);
      }
      return { eventos: [...porEvento].map(([evento, lotes]) => ({ evento, lotes: [...lotes].filter(([, qtd]) => qtd !== 0).map(([lote, qtd]) => ({ lote, qtd })) })), baseDia: antes || null };
    },
  };
}

const fmt = (n) => Number(n).toLocaleString('pt-BR');
const limpa = (s) => String(s).replace(/^LOTE EXTRA\s*/i, '').trim();
// texto do Telegram (um por evento): "Vendas de hoje — EVENTO / • Arena Meia: +10 / Total do dia: +15"
function textosRelatorio(v, diaBR) {
  const dd = diaBR.split('-').reverse().join('/');
  return v.eventos.map(({ evento, lotes }) => {
    const total = lotes.reduce((t, l) => t + l.qtd, 0);
    const linhas = lotes.length ? [...lotes].sort((a, b) => b.qtd - a.qtd).slice(0, 60).map((l) => `• ${limpa(l.lote)}: ${l.qtd > 0 ? '+' : ''}${fmt(l.qtd)}`) : [v.baseDia ? 'Sem vendas hoje.' : 'Sem vendas desde que o monitoramento começou hoje.'];
    return `📊 Relatório do dia ${dd}\n${evento}\n\n${linhas.join('\n')}${lotes.length ? `\n\nTotal do dia: ${total > 0 ? '+' : ''}${fmt(total)}` : ''}${v.baseDia ? '' : '\n(1º dia: só conta as vendas depois da primeira leitura; a partir de amanhã compara com o fim do dia anterior)'}`;
  });
}
module.exports = { criarFechamento, textosRelatorio };
