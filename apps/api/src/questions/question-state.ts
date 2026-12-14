export type QuestionState = 'open' | 'sent' | 'answered';
export type QuestionAction = 'edit' | 'send' | 'answer';

/**
 * Luật trạng thái câu hỏi (WF-01): open → sent (gửi khách) → answered.
 * Sửa nội dung chỉ khi chưa trả lời; trả lời lại được (cập nhật câu trả lời).
 * Trả null nếu không hợp lệ.
 */
export function nextQuestionStatus(
  status: QuestionState,
  action: QuestionAction,
): QuestionState | null {
  switch (action) {
    case 'edit':
      return status === 'answered' ? null : status;
    case 'send':
      return status === 'open' ? 'sent' : null;
    case 'answer':
      return 'answered';
  }
}
