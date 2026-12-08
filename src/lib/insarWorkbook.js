/**
 * Helpers for inspecting InSAR Excel buffers.
 * Workbook bytes themselves come from S3 SAR EXCEL DATA (see sarExcelData.js) —
 * SharePoint / remote URLs are no longer used.
 */
import ExcelJS from 'exceljs'

export async function inspectInsarWorkbook(buf) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf)
  const sheets = []
  for (const s of wb.worksheets) {
    const headers = []
    s.getRow(1).eachCell((c, i) => {
      headers[i] = String(c.value ?? '')
    })
    const cols = headers.filter(Boolean)
    const dcols = cols.filter((c) => /^D_\d{8}$/.test(c))
    sheets.push({
      name: s.name,
      rows: Math.max(0, s.rowCount - 1),
      hasVelocity: cols.includes('velocity'),
      hasSubArea: cols.includes('SubArea ID'),
      displacementEpochs: dcols.length,
      firstEpoch: dcols[0] || null,
      lastEpoch: dcols[dcols.length - 1] || null,
      usable: cols.includes('velocity') && dcols.length >= 5,
    })
  }
  return {
    sheetCount: sheets.length,
    usableSheets: sheets.filter((x) => x.usable).map((x) => x.name),
    sheets,
  }
}
