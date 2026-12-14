/* ============================================
   AI 智能错题本 - 交互逻辑
   Day 6：整合识别、分析、练习与保存，并支持失败后继续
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
  const checkAiBtn = document.getElementById('checkAiBtn');
  const aiConnectionStatus = document.getElementById('aiConnectionStatus');
  const studentAnswerInput = document.getElementById('studentAnswer');
  const answerImageInput = document.getElementById('answerImageInput');
  const chooseAnswerImageBtn = document.getElementById('chooseAnswerImageBtn');
  const answerOcrStatus = document.getElementById('answerOcrStatus');
  const answerOcrMarker = window.NotebookPrompts?.ANSWER_OCR_MARKER || '【看不清】';
  const answerReviewMessage = '请对照照片，把作答里的“' + answerOcrMarker + '”替换成原文后再分析。';
  const analyzeBtn = document.getElementById('analyzeBtn');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const editingHint = document.getElementById('editingHint');
  const analysisPanel = document.getElementById('analysisPanel');
  const analysisStatus = document.getElementById('analysisStatus');
  const analysisResult = document.getElementById('analysisResult');
  const generateBtn = document.getElementById('generateBtn');
  const practicePanel = document.getElementById('practicePanel');
  const practiceStatus = document.getElementById('practiceStatus');
  const practiceResult = document.getElementById('practiceResult');
  const processBtn = document.getElementById('processBtn');
  const retryWorkflowBtn = document.getElementById('retryWorkflowBtn');
  const confirmReviewBtn = document.getElementById('confirmReviewBtn');
  const workflowStatus = document.getElementById('workflowStatus');
  const workflowLog = document.getElementById('workflowLog');
  const mistakeSearch = document.getElementById('mistakeSearch');
  const subjectFilter = document.getElementById('subjectFilter');
  const knowledgeFilter = document.getElementById('knowledgeFilter');
  const notebookStats = window.NotebookStats;
  const statsPanel = notebookStats.createPanel(document, summary => window.NotebookAI.generateStudyComment(summary));
  const stepLabels = {ocr:'识别题目',analysis:'错因分析',practice:'变式练习',save:'本地保存'};
  const verdictLabels = {incorrect:'作答存在问题',correct:'作答正确',insufficient:'信息不足，需要补充'};
  let selectedImage = null;
  let savedImage = null;
  let busy = false;
  let editingId = null;
  let currentAnalysis = null;
  let analysisSignature = null;
  let analysisDirty = false;
  let currentPractice = null;
  let practiceDirty = false;
  let baselineSignature = inputSignature();
  let workflowReviewPending = false;
  const processor = window.NotebookWorkflow && window.NotebookWorkflow.createProcessor({
    recognizeImage:(...args)=>window.NotebookAI.recognizeImage(...args),
    analyzeError:(...args)=>window.NotebookAI.analyzeError(...args),
    generatePractice:(...args)=>window.NotebookAI.generatePractice(...args),
    onOCR:applyOCR,
    onAnalysis:applyAnalysis,
    onPractice:applyPractice,
    onStep:renderWorkflowStep,
    save:()=>persistCurrentRecord(true)
  });

  // 页面一打开，先把已保存的错题显示出来
  try { renderList(); }
  catch { showToast('已有数据读取失败，请先保留浏览器数据并联系维护者。', 'error'); }

  function refreshFilteredList() {
    try { renderList(); }
    catch { showToast('读取错题失败，请检查浏览器存储。', 'error'); }
  }
  mistakeSearch.addEventListener('input', refreshFilteredList);
  subjectFilter.addEventListener('change', refreshFilteredList);
  knowledgeFilter.addEventListener('change', refreshFilteredList);
  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (event.key === STORAGE_KEY || event.key === null)) {
      refreshFilteredList();
    }
  });
  document.getElementById('clearFilters').addEventListener('click', () => {
    mistakeSearch.value = '';
    subjectFilter.value = '';
    knowledgeFilter.value = '';
    refreshFilteredList();
  });

  // 手动保存和全流程共用同一份存储逻辑。
  function persistCurrentRecord(keepOpen = false) {
    const subject = subjectInput.value;
    const question = questionInput.value.trim();

    // _check：题目不能为空
    if (!question) {
      questionInput.focus();
      throw new Error('请先输入题目内容');
    }

    try {
      // 图片只用于本次识别，不将整张图片存入 localStorage。
      const mistakes = loadMistakes();

      const input = analysisInput();
      let errorAnalysis = currentAnalysis && analysisSignature === inputSignature() ? currentAnalysis : null;
      const practiceSet = currentPractice && currentPractice.sourceSignature === practiceSourceSignature() ? currentPractice : null;
      const fields = {subject,question,knowledgePoint:input.knowledgePoint,studentAnswer:input.studentAnswer,errorAnalysis,practiceSet,updatedAt:new Date().toISOString()};
      let recordId = editingId;
      if (editingId === null) {
        recordId = Date.now();
        mistakes.unshift({id:recordId,...fields,time:new Date().toLocaleString('zh-CN')});
      } else {
        const index = mistakes.findIndex(item => item.id === editingId);
        if (index < 0) throw new Error('原记录已不存在');
        // 未改输入时保留历史分析，避免重存旧记录时丢失原有字段。
        if (!errorAnalysis && inputSignature() === baselineSignature && !analysisDirty) {
          fields.errorAnalysis = mistakes[index].errorAnalysis || null;
        }
        if (!practiceSet && inputSignature() === baselineSignature && !analysisDirty && !practiceDirty) {
          fields.practiceSet = mistakes[index].practiceSet || null;
        }
        mistakes[index] = {...mistakes[index],...fields};
      }

      // 存回 localStorage
      saveMistakes(mistakes);
      // 写入成功即记住记录 ID，后续界面刷新失败再重试也不会重复新增。
      editingId = recordId;

      // 刷新列表 + 提示
      renderList();
      if (keepOpen) {
        analysisDirty=false;practiceDirty=false;baselineSignature=inputSignature();
        savedImage = selectedImage;
        cancelEditBtn.hidden=false;editingHint.hidden=false;saveBtn.textContent='💾 保存修改';
      } else resetForm();
      return {id:recordId,...fields};
    } catch { throw new Error('保存失败，请检查浏览器存储是否可用或空间是否充足。输入与结果已保留。'); }
  }
  saveBtn.addEventListener('click', () => {
    try { persistCurrentRecord();showToast('保存成功！'); }
    catch(error) { showToast(error.message,'error'); }
  });
  processBtn.addEventListener('click',()=>processMistake());
  retryWorkflowBtn.addEventListener('click',()=>processMistake());
  confirmReviewBtn.addEventListener('click',()=>processMistake(true));
  checkAiBtn.addEventListener('click', async () => {
    checkAiBtn.disabled = true;
    aiConnectionStatus.hidden = false;
    aiConnectionStatus.dataset.state = 'info';
    aiConnectionStatus.textContent = '正在检查 AI 接入点…';
    try {
      if (!window.NotebookAI?.checkConnection) throw new Error('连接检查组件未加载，请确认试用包已完整解压。');
      await window.NotebookAI.checkConnection();
      aiConnectionStatus.dataset.state = 'success';
      aiConnectionStatus.textContent = '当前能访问 AI 接入点。请重试识别，或点击“从中断处继续”。';
    } catch (error) {
      aiConnectionStatus.dataset.state = 'error';
      aiConnectionStatus.textContent = error.message;
    } finally { checkAiBtn.disabled = false; }
  });

  for (const field of [questionInput, knowledgeInput, studentAnswerInput]) {
    field.addEventListener('input', () => invalidateAnalysis('输入已修改，请重新分析后保存。'));
  }
  studentAnswerInput.addEventListener('input', () => {
    if (!studentAnswerInput.value.includes(answerOcrMarker)) setAnswerOcrStatus('');
  });
  subjectInput.addEventListener('change', () => invalidateAnalysis('科目已修改，请重新分析后保存。'));
  cancelEditBtn.addEventListener('click', () => {
    if (hasUnsavedChanges() && !confirm('当前修改尚未保存，确定返回新建吗？')) return;
    resetForm();
  });
  analyzeBtn.addEventListener('click', async () => {
    if (busy || focusUnclearAnswer()) return;
    const input = analysisInput();
    if (!input.question) { showToast('请先输入或识别题目内容。','error'); questionInput.focus(); return; }
    if (!input.studentAnswer) { showToast('请填写你的答案或解题过程。','error'); studentAnswerInput.focus(); return; }
    setBusy(true,'analysis');
    setAnalysisStatus('分析中，请稍候…');
    const requestedSignature = inputSignature();
    try {
      if (!window.NotebookAI || !window.NotebookAI.analyzeError) throw new Error('分析组件加载不完整，请刷新后重试。');
      const result = await window.NotebookAI.analyzeError(input, {onProgress:event => {
        if (event.phase === 'output-retry') setAnalysisStatus('分析返回不完整，正在自动重试一次…');
      }});
      if (requestedSignature !== inputSignature()) throw new Error('输入已经变化，请重新分析。');
      applyAnalysis(result);
      analysisPanel.scrollIntoView({behavior:'smooth',block:'start'});
    } catch (error) {
      setAnalysisStatus(error.message + (currentAnalysis ? '\n原来的分析结果仍然保留。' : ''),'error');
    } finally { setBusy(false); }
  });

  generateBtn.addEventListener('click', async () => {
    if (busy) return;
    if (!canGeneratePractice()) { setPracticeStatus('请先补全题目并完成错因分析。','warning'); return; }
    const requestedSignature = practiceSourceSignature();
    setBusy(true,'practice');
    setPracticeStatus('正在生成并核对三道变式题，请稍候…');
    try {
      if (!window.NotebookAI || !window.NotebookAI.generatePractice) throw new Error('练习组件加载不完整，请刷新后重试。');
      const result = await window.NotebookAI.generatePractice({...analysisInput(),errorAnalysis:currentAnalysis}, {onProgress:event => {
        if (event.phase === 'review') setPracticeStatus('练习初稿已生成，正在核对题意与答案…');
        if (event.phase === 'output-retry') setPracticeStatus(`${event.task}返回不完整，正在自动重试一次…`);
      }});
      if (requestedSignature !== practiceSourceSignature()) throw new Error('原题或分析已经变化，请重新生成。');
      if (result.status === 'insufficient') throw new Error('暂不能生成：' + result.message);
      applyPractice({...result,sourceSignature:requestedSignature,generatedAt:new Date().toISOString()});
      practicePanel.scrollIntoView({behavior:'smooth',block:'start'});
    } catch (error) {
      setPracticeStatus(error.message + (currentPractice ? '\n原来的一组练习仍然保留。' : ''),'error');
    } finally { setBusy(false); }
  });

  chooseImageBtn.addEventListener('click', () => imageInput.click());
  imageInput.addEventListener('change', async () => {
    const file = imageInput.files[0];
    if (!file) return;
    selectedImage = null;
    if (processor) processor.resetRecognition();
    workflowReviewPending=false;
    resetWorkflowDisplay();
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
    if (processor) processor.resetRecognition();
    workflowReviewPending=false;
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
      applyOCR(result);
    } catch (error) { setStatus(error.message, 'error'); }
    finally { setBusy(false); }
  });

  chooseAnswerImageBtn.addEventListener('click', () => answerImageInput.click());
  answerImageInput.addEventListener('change', async () => {
    const file = answerImageInput.files[0];
    answerImageInput.value = '';
    if (!file || busy) return;
    if (studentAnswerInput.value.trim() && !confirm('识别成功后会替换已有作答。要继续吗？')) return;
    setBusy(true, 'answer-ocr');
    setAnswerOcrStatus('正在逐行识别作答照片…');
    let transcription;
    try {
      if (!window.NotebookAI?.recognizeAnswerImage) throw new Error('作答识别功能加载失败，请刷新后重试。');
      transcription = await window.NotebookAI.recognizeAnswerImage(await prepareImage(file));
    } catch (error) {
      setAnswerOcrStatus(error.message, 'error');
      return;
    } finally { setBusy(false); }
    if (studentAnswerInput.value !== transcription) {
      studentAnswerInput.value = transcription;
      invalidateAnalysis('作答已更新，请核对后重新分析。');
    }
    if (!focusUnclearAnswer()) {
      setAnswerOcrStatus('已逐行填入作答，请对照原图核对。', 'success');
      studentAnswerInput.focus();
    }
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
    const subjectOf = item => item.subject || '其他';
    updateFilterOptions(subjectFilter, mistakes.map(subjectOf));
    updateFilterOptions(knowledgeFilter, mistakes.map(notebookStats.knowledgeOf));
    const query = mistakeSearch.value.trim().normalize('NFKC').toLowerCase();
    const filtered = mistakes.filter(item => {
      const subject = subjectOf(item);
      const knowledge = notebookStats.knowledgeOf(item);
      if (subjectFilter.value && subjectFilter.value !== subject) return false;
      if (knowledgeFilter.value && knowledgeFilter.value !== knowledge) return false;
      return !query || [item.question, item.studentAnswer, subject, knowledge].some(value =>
        String(value ?? '').normalize('NFKC').toLowerCase().includes(query));
    });
    count.textContent = query || subjectFilter.value || knowledgeFilter.value
      ? `显示 ${filtered.length} / ${mistakes.length} 道`
      : `共 ${mistakes.length} 道`;
    empty.style.display = filtered.length ? 'none' : 'block';
    empty.querySelector('p').textContent = mistakes.length ? '没有符合条件的错题。' : '还没有错题，先在上面录入一道吧～';

    // 清空列表
    list.innerHTML = '';

    // 逐条生成错题卡片
    filtered.forEach(item => {
      const div = document.createElement('div');
      div.className = 'list-item';
      div.dataset.id = String(item.id);
      div.innerHTML = `
        <div class="item-meta">
          <span class="subject-tag">${escapeHtml(item.subject || '其他')}</span>
          <span class="mastery-tag${item.mastered === true ? ' is-mastered' : ''}">${item.mastered === true ? '已掌握' : '待复习'}</span>
          <span class="time">${escapeHtml(item.time || '')}</span>
        </div>
        ${item.knowledgePoint ? `<div class="knowledge-tag">知识点：${escapeHtml(item.knowledgePoint)}</div>` : ''}
        <div class="item-question">${escapeHtml(item.question)}</div>
        ${item.studentAnswer ? `<details class="student-answer"><summary>我的作答</summary><p>${escapeHtml(item.studentAnswer)}</p></details>` : ''}
        ${item.errorAnalysis ? `<p class="saved-analysis">已保存分析${verdictLabels[item.errorAnalysis.verdict] ? '：' + verdictLabels[item.errorAnalysis.verdict] : ''}</p>` : ''}
        ${item.practiceSet && Array.isArray(item.practiceSet.questions) && item.practiceSet.questions.length === 3 ? '<p class="saved-practice">已保存练习：3 道</p>' : ''}
        <div class="list-actions"><button class="view-btn" type="button">查看 / 继续编辑</button><button class="mastery-btn" type="button">${item.mastered === true ? '移回待复习' : '标记已掌握'}</button><button class="delete-btn" type="button">🗑 删除</button></div>
      `;
      div.querySelector('.view-btn').addEventListener('click', () => openMistake(item));
      div.querySelector('.delete-btn').addEventListener('click', () => window.deleteMistake(item.id));
      div.querySelector('.mastery-btn').addEventListener('click', () => toggleMastered(item.id));
      if (busy) div.querySelectorAll('button').forEach(button => { button.disabled = true; });
      list.appendChild(div);
    });
    statsPanel.render(mistakes);
  }

  function updateFilterOptions(select, values) {
    const previous = select.value;
    const sorted = [...new Set(values)].sort((a,b) => a.localeCompare(b,'zh-CN'));
    select.replaceChildren(select.options[0], ...sorted.map(value => new Option(value, value)));
    select.value = sorted.includes(previous) ? previous : '';
  }

  function toggleMastered(id) {
    if (busy) return;
    try {
      const mistakes = loadMistakes();
      const item = mistakes.find(record => record.id === id);
      if (!item) throw new Error('找不到原记录');
      item.mastered = item.mastered !== true;
      saveMistakes(mistakes);
      renderList();
      showToast(item.mastered ? '已标记为掌握' : '已移回待复习');
      const row = [...list.children].find(card => card.dataset.id === String(id));
      row?.querySelector('.mastery-btn')?.focus();
    } catch { showToast('更新掌握状态失败，请重试。', 'error'); }
  }

  // 删除前由使用者确认，继续编辑时保持同一条记录。
  window.deleteMistake = function(id) {
    if (busy) return;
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

  function setAnswerOcrStatus(message, state = 'info') {
    answerOcrStatus.textContent = message;
    answerOcrStatus.dataset.state = state;
    answerOcrStatus.hidden = !message;
  }

  function focusUnclearAnswer() {
    const position = studentAnswerInput.value.indexOf(answerOcrMarker);
    if (position < 0) return false;
    setAnswerOcrStatus(answerReviewMessage, 'warning');
    studentAnswerInput.focus();
    studentAnswerInput.setSelectionRange(position, position + answerOcrMarker.length);
    return true;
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
    answerImageInput.disabled = value;
    chooseAnswerImageBtn.disabled = value;
    chooseAnswerImageBtn.textContent = value && task === 'answer-ocr' ? '识别作答中…' : '📷 识别作答照片';
    analyzeBtn.disabled = value;
    cancelEditBtn.disabled = value;
    saveBtn.disabled = value;
    processBtn.disabled = value || !processor;
    retryWorkflowBtn.disabled = value;
    confirmReviewBtn.disabled = value;
    processBtn.textContent = value && task === 'workflow' ? '处理中，请稍候…' : '🚀 一键完成并保存';
    generateBtn.disabled = value || !canGeneratePractice();
    recognizeBtn.textContent = value && task === 'ocr' ? '识别中…' : value ? '处理中…' : '识别并填入';
    analyzeBtn.textContent = value && task === 'analysis' ? '分析中…' : '🤖 AI 分析错因';
    generateBtn.textContent = value && task === 'practice' ? '生成中…' : currentPractice ? '🧩 重新生成 3 道变式题' : '🧩 生成 3 道变式题';
    list.querySelectorAll('button').forEach(button => { button.disabled = value; });
    document.getElementById('uploadZone').setAttribute('aria-busy', String(value));
    practicePanel.setAttribute('aria-busy', String(value && task === 'practice'));
    document.getElementById('workflowPanel').setAttribute('aria-busy',String(value && task === 'workflow'));
  }

  function analysisInput() {
    return {question:questionInput.value.trim(),studentAnswer:studentAnswerInput.value.trim(),subject:subjectInput.value,knowledgePoint:knowledgeInput.value.trim()};
  }
  function inputSignature() { return JSON.stringify(analysisInput()); }
  function hasUnsavedChanges() {
    const newImage = selectedImage !== null && selectedImage !== savedImage;
    return inputSignature() !== baselineSignature || analysisDirty || practiceDirty || newImage;
  }
  function setAnalysisStatus(message, state = 'info') { analysisStatus.textContent = message; analysisStatus.dataset.state = state; }
  function invalidateAnalysis(message) {
    if (!busy) resetWorkflowDisplay('内容已修改，将根据当前题目与作答重新处理。');
    invalidatePractice('题目或作答已修改，请重新分析并生成练习。');
    if (!currentAnalysis) return;
    currentAnalysis = null;
    analysisSignature = null;
    analysisDirty = true;
    analysisResult.hidden = true;
    generateBtn.disabled = true;
    setAnalysisStatus(message,'warning');
  }
  function clearImage() {
    if (processor) processor.resetRecognition();
    workflowReviewPending=false;
    selectedImage = null;
    savedImage = null;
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
    setAnswerOcrStatus('');
    currentAnalysis = null;
    analysisSignature = null;
    analysisDirty = false;
    currentPractice = null;
    practiceDirty = false;
    practiceResult.hidden = true;
    setPracticeStatus('先完成错因分析，再生成对应的练习题。');
    analysisResult.hidden = true;
    cancelEditBtn.hidden = true;
    editingHint.hidden = true;
    saveBtn.textContent = '💾 保存错题';
    setAnalysisStatus('填写题目和你的作答后，点击“AI 分析错因”。');
    clearImage();
    baselineSignature = inputSignature();
    setBusy(false);
    resetWorkflowDisplay();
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
  function practiceSourceSignature() { return JSON.stringify({...analysisInput(),errorAnalysis:currentAnalysis}); }
  function canGeneratePractice() {
    return currentAnalysis && currentAnalysis.verdict !== 'insufficient' && analysisSignature === inputSignature();
  }
  function setPracticeStatus(message, state = 'info') { practiceStatus.textContent=message;practiceStatus.dataset.state=state; }
  function invalidatePractice(message) {
    if (!currentPractice) return;
    currentPractice=null;
    practiceDirty=true;
    practiceResult.hidden=true;
    generateBtn.textContent='🧩 生成 3 道变式题';
    setPracticeStatus(message,'warning');
  }
  function validSavedPractice(value) {
    return value && value.status === 'ok' && canGeneratePractice() && value.sourceSignature === practiceSourceSignature()
      && typeof value.goal === 'string' && Array.isArray(value.questions) && value.questions.length === 3
      && value.questions.every((item,index)=>item && item.id === index+1 && ['基础巩固','同类应用','适度进阶'][index] === item.level
        && ['question','answer','checkPoint'].every(key=>typeof item[key] === 'string')
        && Array.isArray(item.solution) && item.solution.every(step=>typeof step === 'string'));
  }
  function renderPractice(result) {
    document.getElementById('practiceGoal').textContent='练习目标：' + result.goal;
    const questions=document.getElementById('practiceQuestions');
    questions.replaceChildren();
    for (const item of result.questions) {
      const card=document.createElement('article');card.className='practice-question';
      const heading=document.createElement('h3');heading.textContent=`第 ${item.id} 题 · ${item.level}`;
      const question=document.createElement('p');question.textContent=item.question;
      const details=document.createElement('details');details.className='practice-answer';
      const summary=document.createElement('summary');summary.textContent='查看参考答案与解析';
      const answerHeading=document.createElement('h4');answerHeading.textContent='参考答案';
      const answer=document.createElement('p');answer.textContent=item.answer;
      const stepsHeading=document.createElement('h4');stepsHeading.textContent='解题步骤';
      const steps=document.createElement('ol');
      for (const step of item.solution) { const li=document.createElement('li');li.textContent=step;steps.appendChild(li); }
      const check=document.createElement('p');check.className='practice-check';check.textContent='检查动作：' + item.checkPoint;
      details.append(summary,answerHeading,answer,stepsHeading,steps,check);
      card.append(heading,question,details);questions.appendChild(card);
    }
    practiceResult.hidden=false;
  }
  function applyOCR(result) {
    questionInput.value=result.question;
    subjectInput.value=result.subject;
    knowledgeInput.value=result.knowledgePoint;
    invalidateAnalysis('题目已更新，请核对它和你的作答是否对应。');
    if (processor) processor.rememberRecognition(selectedImage,result);
    workflowReviewPending=Boolean(result.needsReview);
    const warning=result.uncertainParts.join('；');
    setStatus(result.needsReview ? `识别完成，有内容需要核对。${warning ? '\n'+warning : ''}` : '识别完成，已填入题目、科目和知识点。',result.needsReview ? 'warning' : 'success');
  }
  function applyAnalysis(result,meta={}) {
    if (!meta.reused) invalidatePractice('分析已更新，请重新生成对应的练习题。');
    currentAnalysis=result;analysisSignature=inputSignature();
    analysisDirty=analysisDirty || !meta.reused;
    renderAnalysis(result);
    setAnalysisStatus(result.verdict === 'insufficient' ? '信息不足，请先补充条件；本次不会给出确定解法。' : '分析完成，请核对后保存。',result.verdict === 'insufficient' ? 'warning' : 'success');
    setPracticeStatus(result.verdict === 'insufficient' ? '原题信息不足，先补充条件并重新分析，再生成练习。' : '分析已完成，可以生成三道对应的练习。',result.verdict === 'insufficient' ? 'warning' : 'info');
  }
  function applyPractice(result) {
    currentPractice={...result,sourceSignature:practiceSourceSignature(),generatedAt:result.generatedAt || new Date().toISOString()};
    practiceDirty=true;renderPractice(currentPractice);
    setPracticeStatus('三道练习已生成。先做题，再展开参考答案；核对后保存。','success');
  }
  function resetWorkflowDisplay(message='可以逐步操作，也可以点击“一键完成并保存”。') {
    for (const row of document.querySelectorAll('#workflowSteps [data-step]')) { row.dataset.state='pending';row.querySelector('span').textContent='待开始'; }
    workflowStatus.textContent=message;workflowStatus.dataset.state='info';
    workflowLog.replaceChildren();retryWorkflowBtn.hidden=true;confirmReviewBtn.hidden=!workflowReviewPending;
  }
  function renderWorkflowStep(event) {
    if (event.step === 'ocr' && event.state === 'completed' && event.message === '已确认核对识别内容。') setStatus('已核对识别内容。','success');
    const row=document.querySelector(`#workflowSteps [data-step="${event.step}"]`);
    if (row) { row.dataset.state=event.state;row.querySelector('span').textContent=event.message; }
    const li=document.createElement('li');
    li.textContent=`${new Date().toLocaleTimeString('zh-CN')} · ${stepLabels[event.step] || '检查输入'}：${event.message}`;
    workflowLog.appendChild(li);
    while (workflowLog.childElementCount > 20) workflowLog.firstElementChild.remove();
    workflowStatus.textContent=event.message;
    workflowStatus.dataset.state=event.state === 'error' ? 'error' : event.state === 'paused' ? 'warning' : 'info';
  }
  async function processMistake(confirmReview=false) {
    if (busy || focusUnclearAnswer()) return;
    if (!processor || !window.NotebookAI) { workflowStatus.textContent='全流程组件加载失败，请保留输入并刷新后重试。';return; }
    const request={input:analysisInput(),imageDataUrl:selectedImage,subjects:Array.from(subjectInput.options,option=>option.value),confirmReview,
      analysis:currentAnalysis && analysisSignature === inputSignature() ? {sourceSignature:analysisSignature,result:currentAnalysis} : null,
      practice:currentPractice && currentPractice.sourceSignature === practiceSourceSignature() ? currentPractice : null};
    for (const row of document.querySelectorAll('#workflowSteps [data-step]')) { row.dataset.state='pending';row.querySelector('span').textContent='待开始'; }
    retryWorkflowBtn.hidden=true;confirmReviewBtn.hidden=true;
    let validationField;
    setBusy(true,'workflow');
    try {
      const result=await processor.processMistake(request);
      workflowReviewPending=Boolean(result.paused && result.step === 'ocr');
      confirmReviewBtn.hidden=!workflowReviewPending;
      retryWorkflowBtn.hidden=result.ok || !result.retryable;
      workflowStatus.textContent=result.ok ? '已完成并保存。请核对分析与练习；刷新后可从列表重新打开。' : `${stepLabels[result.step] ? '在“'+stepLabels[result.step]+'”处暂停。' : ''}${result.message}`;
      workflowStatus.dataset.state=result.ok ? 'success' : result.paused ? 'warning' : 'error';
      if (result.step === 'validation') {
        validationField = studentAnswerInput.value.trim() ? questionInput : studentAnswerInput;
      }
    } catch {
      workflowStatus.textContent='流程暂未完成，输入与已有结果仍然保留，请从中断处继续。';workflowStatus.dataset.state='error';retryWorkflowBtn.hidden=false;
    } finally {
      setBusy(false);
      validationField?.focus();
    }
  }
  function openMistake(item) {
    if (busy) return;
    if (hasUnsavedChanges() && !confirm('当前输入尚未保存，确定打开另一条错题吗？')) return;
    clearImage();
    resetWorkflowDisplay();
    editingId = item.id;
    const subject = item.subject || '其他';
    if (!Array.from(subjectInput.options, option => option.value).includes(subject)) {
      const option=document.createElement('option');option.value=subject;option.textContent=subject;subjectInput.appendChild(option);
    }
    subjectInput.value = subject;
    questionInput.value = item.question || '';
    knowledgeInput.value = item.knowledgePoint || '';
    studentAnswerInput.value = item.studentAnswer || '';
    if (studentAnswerInput.value.includes(answerOcrMarker)) setAnswerOcrStatus(answerReviewMessage, 'warning');
    else setAnswerOcrStatus('');
    currentAnalysis = validSavedAnalysis(item.errorAnalysis) ? item.errorAnalysis : null;
    analysisSignature = currentAnalysis ? inputSignature() : null;
    analysisDirty = false;
    currentPractice = validSavedPractice(item.practiceSet) ? item.practiceSet : null;
    practiceDirty = false;
    baselineSignature = inputSignature();
    cancelEditBtn.hidden = false;
    editingHint.hidden = false;
    saveBtn.textContent = '💾 保存修改';
    if (currentAnalysis) { renderAnalysis(currentAnalysis);setAnalysisStatus('已打开保存的分析，可继续编辑或重新分析。','success'); }
    else { analysisResult.hidden=true;setAnalysisStatus('已打开错题，补充作答后可以分析。'); }
    if (currentPractice) { renderPractice(currentPractice);setPracticeStatus('已打开保存的三道练习，参考答案默认收起。','success'); }
    else {
      practiceResult.hidden=true;
      setPracticeStatus(currentAnalysis && currentAnalysis.verdict !== 'insufficient' ? '可以根据这道题的分析生成三道练习。' : '先补全题目并完成错因分析，再生成练习。');
    }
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
