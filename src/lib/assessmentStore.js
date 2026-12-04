export async function saveSection(client, submission, section, rows, scope = null) {
  const { data, error } = await client.rpc('save_assessment_section', {
    p_submission_id: submission.id, p_section: section, p_rows: rows,
    p_expected_revision: submission.edit_revision ?? 0, p_scope: scope,
  })
  if (error) {
    if (error.message?.includes('STALE_REVISION')) throw new Error('此案件已在其他頁面更新。請先保留目前輸入，再重新載入核對。')
    if (error.message?.includes('LINKED_ROWS')) throw new Error('此控制重點已有自評、改善或附件資料，請保留該項並修正內容。')
    throw new Error('儲存未完成，目前輸入仍保留。請稍後重試；若持續失敗，請聯絡管理者。')
  }
  return data
}
