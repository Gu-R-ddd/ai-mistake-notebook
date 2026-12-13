/* Day7 学习统计。图表、明细和评语共享同一份汇总。 */
(function (global) {
  'use strict';

  function knowledgeOf(item) {
    return String(item.knowledgePoint || '').trim() || '未标注知识点';
  }

  function summarize(items) {
    const groups = new Map();
    let mastered = 0;
    for (const item of items) {
      const label = String(item.knowledgePoint || '').trim();
      if (!groups.has(label)) groups.set(label, {knowledgePoint: knowledgeOf(item), labelled: Boolean(label), pending: 0, mastered: 0});
      const row = groups.get(label);
      if (item.mastered === true) {
        row.mastered++;
        mastered++;
      } else {
        row.pending++;
      }
    }
    const rows = [...groups.values()].sort((a, b) =>
      b.pending - a.pending || a.knowledgePoint.localeCompare(b.knowledgePoint, 'zh-CN'));
    return {total: items.length, pending: items.length - mastered, mastered, rows};
  }

  function createPanel(document, generateComment) {
    const byId = id => document.getElementById(id);
    const button = byId('commentBtn');
    const status = byId('commentStatus');
    const comment = byId('studyComment');
    const scroller = byId('chartScroller');
    const details = byId('statsDetails');
    let chart;
    let summary;
    let signature;
    let generating = false;

    function render(items) {
      const next = summarize(items);
      const nextSignature = JSON.stringify(next);
      if (signature === nextSignature) return;
      summary = next;
      signature = nextSignature;
      byId('totalMistakes').textContent = summary.total;
      byId('pendingMistakes').textContent = summary.pending;
      byId('masteredMistakes').textContent = summary.mastered;
      byId('statsEmpty').hidden = summary.pending > 0;
      byId('statsEmpty').textContent = summary.total ? '当前没有待复习的错题。' : '保存错题后，这里会显示学习统计。';
      details.hidden = !summary.total;
      byId('statsRows').replaceChildren(...summary.rows.map(row => {
        const tr = document.createElement('tr');
        for (const value of [row.knowledgePoint, row.pending, row.mastered]) {
          const cell = document.createElement('td');
          cell.textContent = value;
          tr.append(cell);
        }
        return tr;
      }));
      if (chart) { chart.destroy(); chart = null; }
      scroller.hidden = true;
      byId('chartUnavailable').hidden = true;
      if (summary.pending) {
        try {
          const rows = summary.rows.filter(row => row.pending > 0);
          scroller.hidden = false;
          byId('chartArea').style.height = Math.max(155, rows.length * 32 + 42) + 'px';
          chart = new global.Chart(byId('knowledgeChart'), {
            type: 'bar',
            data: {
              labels: rows.map(row => row.knowledgePoint),
              datasets: [{label: '待复习', data: rows.map(row => row.pending), backgroundColor: '#2563eb', borderRadius: 5, maxBarThickness: 20}]
            },
            options: {
              indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
              plugins: {legend: {display: false}},
              scales: {
                x: {beginAtZero: true, ticks: {precision: 0}},
                y: {ticks: {autoSkip: false, callback(index) {
                  const label = Array.from(this.getLabelForValue(index));
                  return label.length > 13 ? label.slice(0, 12).join('') + '…' : label.join('');
                }}}
              }
            }
          });
        } catch {
          scroller.hidden = true;
          byId('chartUnavailable').hidden = false;
          details.open = true;
        }
      }
      comment.hidden = true;
      comment.textContent = '';
      status.textContent = generating ? '统计已变化，请等当前请求结束后重新生成。' : '';
      status.dataset.state = 'info';
      button.disabled = generating || !summary.total;
    }

    button.addEventListener('click', async () => {
      if (generating || !summary?.total) return;
      generating = true;
      button.disabled = true;
      const requestedSignature = signature;
      status.textContent = '正在生成学情评语…';
      status.dataset.state = 'info';
      try {
        const result = await generateComment(summary);
        if (requestedSignature !== signature) return;
        comment.textContent = result.comment;
        comment.hidden = false;
        status.textContent = '';
      } catch (error) {
        if (requestedSignature !== signature) return;
        status.textContent = error.message;
        status.dataset.state = 'error';
      } finally {
        generating = false;
        button.disabled = !summary?.total;
        if (requestedSignature !== signature) status.textContent = '统计已变化，可以重新生成评语。';
      }
    });
    return {render};
  }

  global.NotebookStats = Object.freeze({knowledgeOf, createPanel});
})(window);
