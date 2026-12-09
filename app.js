/* ============================================
   AI 智能错题本 - 交互逻辑
   Day 4：保留 OCR 与旧记录，加入学生作答、错因分析和继续编辑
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
  const studentAnswerInput = document.getElementById('studentAnswer');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const editingHint = document.getElementById('editingHint');
  const analysisPanel = document.getElementById('analysisPanel');
  const analysisStatus = document.getElementById('analysisStatus');
  const analysisResult = document.getElementById('analysisResult');
  const verdictLabels = {incorrect:'作答存在问题',correct:'作答正确',insufficient:'信息不足，需要补充'};
  let selectedImage = null;
  let busy = false;
  let editingId = null;
  let currentAnalysis = null;
  let analysisSignature = null;
  let analysisDirty = false;
  let baselineSignature = inputSignature();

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

      const input = analysisInput();
      let errorAnalysis = currentAnalysis && analysisSignature === inputSignature() ? currentAnalysis : null;
      const fields = {subject,question,knowledgePoint:input.knowledgePoint,studentAnswer:input.studentAnswer,errorAnalysis,updatedAt:new Date().toISOString()};
      if (editingId === null) {
        mistakes.unshift({id:Date.now(),...fields,time:new Date().toLocaleString('zh-CN')});
      } else {
        const index = mistakes.findIndex(item => item.id === editingId);
        if (index < 0) throw new Error('原记录已不存在');
        // 未改输入时保留历史分析，避免重存旧记录时丢失原有字段。
        if (!errorAnalysis && inputSignature() === baselineSignature && !analysisDirty) {
          fields.errorAnalysis = mistakes[index].errorAnalysis || null;
        }
        mistakes[index] = {...mistakes[index],...fields};
      }

      // 存回 localStorage
      saveMistakes(mistakes);

      // 刷新列表 + 提示
      renderList();
      resetForm();
      showToast('保存成功！');
    } catch { showToast('保存失败，请检查浏览器存储是否可用或空间是否充足。', 'error'); }
  });

  for (const field of [questionInput, knowledgeInput, studentAnswerInput]) {
    field.addEventListener('input', () => invalidateAnalysis('输入已修改，请重新分析后保存。'));
  }
  subjectInput.addEventListener('change', () => invalidateAnalysis('科目已修改，请重新分析后保存。'));
  cancelEditBtn.addEventListener('click', () => {
    if (hasUnsavedChanges() && !confirm('当前修改尚未保存，确定返回新建吗？')) return;
    resetForm();
  });
  analyzeBtn.addEventListener('click', async () => {
    if (busy) return;
    const input = analysisInput();
    if (!input.question) { showToast('请先输入或识别题目内容。','error'); questionInput.focus(); return; }
    if (!input.studentAnswer) { showToast('请填写你的答案或解题过程。','error'); studentAnswerInput.focus(); return; }
    setBusy(true,'analysis');
    setAnalysisStatus('分析中，请稍候…');
    const requestedSignature = inputSignature();
    try {
      if (!window.NotebookAI || !window.NotebookAI.analyzeError) throw new Error('分析组件加载不完整，请刷新后重试。');
      const result = await window.NotebookAI.analyzeError(input);
      if (requestedSignature !== inputSignature()) throw new Error('输入已经变化，请重新分析。');
      currentAnalysis = result;
      analysisSignature = requestedSignature;
      analysisDirty = true;
      renderAnalysis(result);
      setAnalysisStatus(result.verdict === 'insufficient' ? '信息不足，请先补充条件；本次不会给出确定解法。' : '分析完成，请核对后保存。',result.verdict === 'insufficient' ? 'warning' : 'success');
      analysisPanel.scrollIntoView({behavior:'smooth',block:'start'});
    } catch (error) {
      setAnalysisStatus(error.message + (currentAnalysis ? '\n原来的分析结果仍然保留。' : ''),'error');
    } finally { setBusy(false); }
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
    setBusy(true,'ocr');
    setStatus('识别中，请稍候…');
    try {
      if (!window.NotebookAI) throw new Error('识别功能加载失败，请刷新页面后重试。');
      const subjects = Array.from(subjectInput.options, option => option.value);
      const result = await window.NotebookAI.recognizeImage(selectedImage, subjects);
      // 只有完整识别成功后才填入，失败时保留原来的输入。
      questionInput.value = result.question;
      subjectInput.value = result.subject;
      knowledgeInput.value = result.knowledgePoint;
      invalidateAnalysis('题目已更新，请核对它和你的作答是否对应，再重新分析。');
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
    if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item !== 'object')) throw new Error('存储数据格式异常');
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
        ${item.studentAnswer ? `<details class="student-answer"><summary>我的作答</summary><p>${escapeHtml(item.studentAnswer)}</p></details>` : ''}
        ${item.errorAnalysis ? `<p class="saved-analysis">已保存分析${verdictLabels[item.errorAnalysis.verdict] ? '：' + verdictLabels[item.errorAnalysis.verdict] : ''}</p>` : ''}
        <div class="list-actions"><button class="view-btn" type="button">查看 / 继续编辑</button><button class="delete-btn" type="button">🗑 删除</button></div>
      `;
      div.querySelector('.view-btn').addEventListener('click', () => openMistake(item));
      div.querySelector('.delete-btn').addEventListener('click', () => window.deleteMistake(item.id));
      list.appendChild(div);
    });
  }

  // 删除前由使用者确认，继续编辑时保持同一条记录。
  window.deleteMistake = function(id) {
    if (!confirm('确定要删除这道错题吗？')) return;
    try {
      const mistakes = loadMistakes().filter(item => item.id !== id);
      saveMistakes(mistakes);
      renderList();
      if (editingId === id) resetForm();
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

  function setBusy(value, task = 'image') {
    busy = value;
    imageInput.disabled = value;
    chooseImageBtn.disabled = value;
    recognizeBtn.disabled = value || !selectedImage;
    removeImageBtn.disabled = value;
    subjectInput.disabled = value;
    questionInput.disabled = value;
    knowledgeInput.disabled = value;
    studentAnswerInput.disabled = value;
    analyzeBtn.disabled = value;
    cancelEditBtn.disabled = value;
    saveBtn.disabled = value;
    recognizeBtn.textContent = value && task === 'ocr' ? '识别中…' : value ? '处理中…' : '识别并填入';
    analyzeBtn.textContent = value && task === 'analysis' ? '分析中…' : '🤖 AI 分析错因';
    list.querySelectorAll('button').forEach(button => { button.disabled = value; });
    document.getElementById('uploadZone').setAttribute('aria-busy', String(value));
  }

  function analysisInput() {
    return {question:questionInput.value.trim(),studentAnswer:studentAnswerInput.value.trim(),subject:subjectInput.value,knowledgePoint:knowledgeInput.value.trim()};
  }
  function inputSignature() { return JSON.stringify(analysisInput()); }
  function hasUnsavedChanges() { return inputSignature() !== baselineSignature || analysisDirty || selectedImage !== null; }
  function setAnalysisStatus(message, state = 'info') { analysisStatus.textContent = message; analysisStatus.dataset.state = state; }
  function invalidateAnalysis(message) {
    if (!currentAnalysis) return;
    currentAnalysis = null;
    analysisSignature = null;
    analysisDirty = true;
    analysisResult.hidden = true;
    setAnalysisStatus(message,'warning');
  }
  function clearImage() {
    selectedImage = null;
    imageInput.value = '';
    preview.replaceChildren();
    fileName.textContent = '';
    removeImageBtn.hidden = true;
    setStatus('');
  }
  function resetForm() {
    editingId = null;
    questionInput.value = '';
    knowledgeInput.value = '';
    studentAnswerInput.value = '';
    currentAnalysis = null;
    analysisSignature = null;
    analysisDirty = false;
    analysisResult.hidden = true;
    cancelEditBtn.hidden = true;
    editingHint.hidden = true;
    saveBtn.textContent = '💾 保存错题';
    setAnalysisStatus('填写题目和你的作答后，点击“AI 分析错因”。');
    clearImage();
    baselineSignature = inputSignature();
    setBusy(false);
  }
  function validSavedAnalysis(value) {
    return value && typeof value === 'object' && Object.hasOwn(verdictLabels,value.verdict)
      && ['errorLocation','reason','tip'].every(key => typeof value[key] === 'string')
      && Array.isArray(value.solution) && value.solution.every(step => typeof step === 'string');
  }
  function renderAnalysis(result) {
    document.getElementById('analysisVerdict').textContent = verdictLabels[result.verdict];
    document.getElementById('analysisVerdict').dataset.verdict = result.verdict;
    document.getElementById('errorLocation').textContent = result.errorLocation;
    document.getElementById('errorReason').textContent = result.reason;
    document.getElementById('errorTip').textContent = result.tip;
    const steps = document.getElementById('solutionSteps');
    steps.replaceChildren();
    const solution = result.verdict === 'insufficient' ? [] : result.solution;
    for (const step of solution) { const li=document.createElement('li');li.textContent=step;steps.appendChild(li); }
    document.getElementById('solutionUnavailable').hidden = solution.length > 0;
    const additional = document.getElementById('additionalInfoList');
    additional.replaceChildren();
    for (const info of Array.isArray(result.additionalInfo) ? result.additionalInfo : []) {
      if (typeof info !== 'string') continue;
      const li=document.createElement('li');li.textContent=info;additional.appendChild(li);
    }
    document.getElementById('additionalInfoBox').hidden = !additional.childElementCount;
    analysisResult.hidden = false;
  }
  function openMistake(item) {
    if (busy) return;
    if (hasUnsavedChanges() && !confirm('当前输入尚未保存，确定打开另一条错题吗？')) return;
    clearImage();
    editingId = item.id;
    const subject = item.subject || '其他';
    if (!Array.from(subjectInput.options, option => option.value).includes(subject)) {
      const option=document.createElement('option');option.value=subject;option.textContent=subject;subjectInput.appendChild(option);
    }
    subjectInput.value = subject;
    questionInput.value = item.question || '';
    knowledgeInput.value = item.knowledgePoint || '';
    studentAnswerInput.value = item.studentAnswer || '';
    currentAnalysis = validSavedAnalysis(item.errorAnalysis) ? item.errorAnalysis : null;
    analysisSignature = currentAnalysis ? inputSignature() : null;
    analysisDirty = false;
    baselineSignature = inputSignature();
    cancelEditBtn.hidden = false;
    editingHint.hidden = false;
    saveBtn.textContent = '💾 保存修改';
    if (currentAnalysis) { renderAnalysis(currentAnalysis);setAnalysisStatus('已打开保存的分析，可继续编辑或重新分析。','success'); }
    else { analysisResult.hidden=true;setAnalysisStatus('已打开错题，补充作答后可以分析。'); }
    setBusy(false);
    document.querySelector('.input-card').scrollIntoView({behavior:'smooth',block:'start'});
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
