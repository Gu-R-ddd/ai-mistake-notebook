/* ============================================
   AI 智能错题本 - 交互逻辑
   Day 2：录入 + localStorage 存储 + 列表显示
   ============================================ */

// 存储用的键名（相当于抽屉的标签）
const STORAGE_KEY = 'ai_notebook_mistakes';

// 页面加载完成后执行
document.addEventListener('DOMContentLoaded', () => {

  // 拿到页面上的元素
  const subjectInput = document.getElementById('subject');
  const questionInput = document.getElementById('question');
  const saveBtn = document.getElementById('saveBtn');
  const list = document.getElementById('list');
  const empty = document.getElementById('empty');
  const count = document.getElementById('count');

  // 页面一打开，先把已保存的错题显示出来
  renderList();

  // 点击"保存错题"按钮
  saveBtn.addEventListener('click', () => {
    const subject = subjectInput.value;
    const question = questionInput.value.trim();

    // _check：题目不能为空
    if (!question) {
      showToast('请先输入题目内容');
      questionInput.focus();
      return;
    }

    // 读取已有的错题数组
    const mistakes = loadMistakes();

    // 添加新错题（id 用时间戳，保证唯一）
    mistakes.unshift({
      id: Date.now(),
      subject: subject,
      question: question,
      time: new Date().toLocaleString('zh-CN')
    });

    // 存回 localStorage
    saveMistakes(mistakes);

    // 清空输入框
    questionInput.value = '';

    // 刷新列表 + 提示
    renderList();
    showToast('保存成功！');
  });

  // 从 localStorage 读取错题数据
  function loadMistakes() {
    const data = localStorage.getItem(STORAGE_KEY);
    // 如果没有数据，返回空数组；有就解析成数组
    return data ? JSON.parse(data) : [];
  }

  // 保存错题数据到 localStorage
  function saveMistakes(mistakes) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mistakes));
  }

  // 把错题渲染到页面上
  function renderList() {
    const mistakes = loadMistakes();

    // 更新数量
    count.textContent = `共 ${mistakes.length} 道`;

    // 空状态显示/隐藏
    empty.style.display = mistakes.length === 0 ? 'block' : 'none';

    // 清空列表
    list.innerHTML = '';

    // 逐条生成错题卡片
    mistakes.forEach(item => {
      const div = document.createElement('div');
      div.className = 'list-item';
      div.innerHTML = `
        <div class="item-meta">
          <span class="subject-tag">${item.subject}</span>
          <span class="time">${item.time}</span>
        </div>
        <div class="item-question">${escapeHtml(item.question)}</div>
        <button class="delete-btn" onclick="deleteMistake(${item.id})">🗑 删除</button>
      `;
      list.appendChild(div);
    });
  }

  // 删除错题（挂在 window 上，供按钮的 onclick 调用）
  window.deleteMistake = function(id) {
    if (!confirm('确定要删除这道错题吗？')) return;
    const mistakes = loadMistakes().filter(item => item.id !== id);
    saveMistakes(mistakes);
    renderList();
    showToast('已删除');
  };

  // 防止用户输入 HTML 造成页面错乱（简单转义）
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // 顶部弹出提示
  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2000);
  }

});
