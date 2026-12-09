/* Day 3 OCR Prompt：只提取题目，不解题；不确定的内容交给使用者核对。 */
(function (global) {
  'use strict';
  function buildOCRPrompt(subjects) {
    return `你是错题本的图片文字提取助手。请读取图片中的一道题目，不要解题，也不要把学生的作答混入题目。
保留数字、正负号、分数、括号、上下标和题目条件；不要补写图片里没有的内容。
科目只能从这些选项中选择：${subjects.join('、')}。无法判断时选“其他”。
给出一个简短知识点名称；不能确定时留空。模糊的符号使用 [不清楚] 标记，并在 uncertainParts 中说明位置。
没有题目、无法辨认或图片包含多道题且不能确定要提取哪题时，不要猜测；question 留空，并说明需要重新裁剪或换图。
仅返回一个 json 对象，不要输出 Markdown。格式如下：
{"question":"题目原文","subject":"科目","knowledgePoint":"知识点","needsReview":false,"uncertainParts":[]}`;
  }
  global.NotebookPrompts = Object.freeze({ buildOCRPrompt });
})(window);
