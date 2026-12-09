/* ============================================
   AI 智能错题本 - 交互逻辑
   Day 3：保留手动录入与存储，加入图片预览和 AI 识别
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
  const knowledgeInput = document.getElementById('knowledgePoint');
  const imageInput = document.getElementById('imageInput');
  const chooseImageBtn = document.getElementById('chooseImageBtn');
  const recognizeBtn = document.getElementById('recognizeBtn');
  const removeImageBtn = document.getElementById('removeImageBtn');
  const preview = document.getElementById('imagePreview');
  const fileName = document.getElementById('imageFileName');
  const ocrStatus = document.getElementById('ocrStatus');
  let selectedImage = null;
  let busy = false;

  // 页面一打开，先把已保存的错题显示出来
  try { renderList(); }
  catch { showToast('已有数据读取失败，请先保留浏览器数据并联系维护者。', 'error'); }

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

    try {
      // 图片只用于本次识别，不将整张图片存入 localStorage。
      const mistakes = loadMistakes();

      // 添加新错题，用时间戳作为编号。
      mistakes.unshift({
        id: Date.now(),
        subject: subject,
        question: question,
        knowledgePoint: knowledgeInput.value.trim(),
        time: new Date().toLocaleString('zh-CN')
      });

      // 存回 localStorage
      saveMistakes(mistakes);

      // 清空输入框
      questionInput.value = '';
      knowledgeInput.value = '';

      // 刷新列表 + 提示
      renderList();
      showToast('保存成功！');
    } catch { showToast('保存失败，请检查浏览器存储是否可用或空间是否充足。', 'error'); }
  });

  chooseImageBtn.addEventListener('click', () => imageInput.click());
  imageInput.addEventListener('change', async () => {
    const file = imageInput.files[0];
    if (!file) return;
    selectedImage = null;
    preview.replaceChildren();
    fileName.textContent = '';
    removeImageBtn.hidden = true;
    setBusy(true);
    setStatus('正在处理图片…');
    try {
      selectedImage = await prepareImage(file);
      const img = document.createElement('img');
      img.src = selectedImage;
      img.alt = '已选择的错题图片预览';
      preview.appendChild(img);
      fileName.textContent = file.name;
      removeImageBtn.hidden = false;
      setStatus('图片已就绪，点击“识别并填入”开始识别。');
    } catch (error) {
      imageInput.value = '';
      setStatus(error.message, 'error');
    } finally { setBusy(false); }
  });

  removeImageBtn.addEventListener('click', () => {
    selectedImage = null;
    imageInput.value = '';
    preview.replaceChildren();
    fileName.textContent = '';
    removeImageBtn.hidden = true;
    setStatus('图片已移除，已填入的题目内容仍然保留。');
    setBusy(false);
  });

  recognizeBtn.addEventListener('click', async () => {
    if (busy || !selectedImage) return;
    setBusy(true);
    setStatus('识别中，请稍候…');
    try {
      if (!window.NotebookAI) throw new Error('识别功能加载失败，请刷新页面后重试。');
      const subjects = Array.from(subjectInput.options, option => option.value);
      const result = await window.NotebookAI.recognizeImage(selectedImage, subjects);
      // 只有完整识别成功后才填入，失败时保留原来的输入。
      questionInput.value = result.question;
      subjectInput.value = result.subject;
      knowledgeInput.value = result.knowledgePoint;
      const warning = result.uncertainParts.join('；');
      setStatus(result.needsReview
        ? `识别完成，有内容需要核对。${warning ? '\n' + warning : ''}\n请对照原图修改后保存。`
        : '识别完成，已填入题目、科目和知识点。请对照原图核对后保存。',
      result.needsReview ? 'warning' : 'success');
    } catch (error) { setStatus(error.message, 'error'); }
    finally { setBusy(false); }
  });

  // 从 localStorage 读取错题数据
  function loadMistakes() {
    const data = localStorage.getItem(STORAGE_KEY);
    // 如果没有数据，返回空数组；有就解析成数组
    const parsed = data ? JSON.parse(data) : [];
    if (!Array.isArray(parsed)) throw new Error('存储数据格式异常');
    return parsed;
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
          <span class="subject-tag">${escapeHtml(item.subject || '其他')}</span>
          <span class="time">${escapeHtml(item.time || '')}</span>
        </div>
        ${item.knowledgePoint ? `<div class="knowledge-tag">知识点：${escapeHtml(item.knowledgePoint)}</div>` : ''}
        <div class="item-question">${escapeHtml(item.question)}</div>
        <button class="delete-btn" type="button">🗑 删除</button>
      `;
      div.querySelector('.delete-btn').addEventListener('click', () => window.deleteMistake(item.id));
      list.appendChild(div);
    });
  }

  // 删除错题（挂在 window 上，供按钮的 onclick 调用）
  window.deleteMistake = function(id) {
    if (!confirm('确定要删除这道错题吗？')) return;
    try {
    const mistakes = loadMistakes().filter(item => item.id !== id);
    saveMistakes(mistakes);
    renderList();
    showToast('已删除');
    } catch { showToast('删除失败，原有数据已保留。', 'error'); }
  };

  // 防止用户输入 HTML 造成页面错乱（简单转义）
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // 顶部弹出提示
  function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = type === 'error' ? 'toast error' : 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2000);
  }

  function setStatus(message, state = 'info') {
    ocrStatus.textContent = message;
    ocrStatus.dataset.state = state;
    ocrStatus.hidden = !message;
  }

  function setBusy(value) {
    busy = value;
    imageInput.disabled = value;
    chooseImageBtn.disabled = value;
    recognizeBtn.disabled = value || !selectedImage;
    removeImageBtn.disabled = value;
    subjectInput.disabled = value;
    questionInput.disabled = value;
    knowledgeInput.disabled = value;
    saveBtn.disabled = value;
    recognizeBtn.textContent = value ? '处理中…' : '识别并填入';
    document.getElementById('uploadZone').setAttribute('aria-busy', String(value));
  }

  async function prepareImage(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('请选择 JPG、PNG 或 WebP 图片。');
    }
    if (file.size > 10 * 1024 * 1024) throw new Error('图片超过 10 MB，请先裁剪或缩小。');
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('图片无法打开，请换一张清晰图片。'));
        img.src = objectUrl;
      });
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法处理图片，请换一个浏览器重试。');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      let dataUrl;
      for (const quality of [0.85, 0.7, 0.55]) {
        dataUrl = canvas.toDataURL('image/jpeg', quality);
        if ((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75 <= 2 * 1024 * 1024) return dataUrl;
      }
      throw new Error('图片内容过大，请裁剪到一道题后重试。');
    } finally { URL.revokeObjectURL(objectUrl); }
  }

});
