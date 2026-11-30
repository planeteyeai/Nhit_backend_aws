/**
 * Upload hardening helpers: content sniffing (magic bytes) after multer has stored the file,
 * safe path segments for upload destinations, and ZIP size limits (zip-bomb guard).
 */
import fs from 'fs'
import path from 'path'
import { auditLog } from './audit.js'

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i
const PDF_EXT = /\.pdf$/i

function startsWith(buf, bytes, offset = 0) {
  if (!buf || buf.length < offset + bytes.length) return false
  for (let i = 0; i < bytes.length; i += 1) if (buf[offset + i] !== bytes[i]) return false
  return true
}

/** Detect the real file type from its first bytes. */
export function sniffType(buf) {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return 'gif'
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp'
  if (startsWith(buf, [0x42, 0x4d])) return 'bmp'
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buf, [0x50, 0x4b, 0x05, 0x06])) return 'zip'
  if (startsWith(buf, [0x67, 0x6c, 0x54, 0x46])) return 'glb'
  return 'unknown'
}

function readHead(file) {
  if (file.buffer) return file.buffer.subarray(0, 32)
  if (!file.path) return null
  let fd
  try {
    fd = fs.openSync(file.path, 'r')
    const buf = Buffer.alloc(32)
    const n = fs.readSync(fd, buf, 0, 32, 0)
    return buf.subarray(0, n)
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd)
      } catch {
        /* ignore */
      }
    }
  }
}

function collectFiles(req) {
  const out = []
  if (req.file) out.push(req.file)
  if (Array.isArray(req.files)) out.push(...req.files)
  else if (req.files && typeof req.files === 'object') {
    for (const list of Object.values(req.files)) if (Array.isArray(list)) out.push(...list)
  }
  return out
}

function removeStored(files) {
  for (const f of files) {
    if (f?.path) {
      try {
        fs.unlinkSync(f.path)
      } catch {
        /* already gone */
      }
    }
  }
}

/**
 * Image/PDF uploads: the declared extension must match the actual bytes.
 * Anything else (HTML, SVG, scripts, executables renamed to .jpg) is deleted and rejected.
 */
export function verifyImageOrPdfFiles(req) {
  const files = collectFiles(req)
  for (const f of files) {
    const name = String(f.originalname || '')
    const head = readHead(f)
    const kind = sniffType(head)
    const ok =
      (IMAGE_EXT.test(name) && ['jpeg', 'png', 'gif', 'webp', 'bmp'].includes(kind)) ||
      (PDF_EXT.test(name) && kind === 'pdf') ||
      // panorama uploads accept a ZIP of faces
      (/\.zip$/i.test(name) && kind === 'zip' && f.__allowZip)
    if (!ok) {
      removeStored(files)
      auditLog('upload.rejected', { reason: 'content_mismatch', ext: path.extname(name).slice(0, 10), kind }, req, 'warn')
      const err = new Error('Uploaded file content does not match its type')
      err.status = 400
      throw err
    }
  }
}

/**
 * Wrap a multer instance so every `.single/.array/.any/.fields` handler also sniffs content.
 * @param {import('multer').Multer} instance
 * @param {{ allowZip?: boolean }} [opts]
 */
export function withContentCheck(instance, opts = {}) {
  const wrap = (mw) => (req, res, next) =>
    mw(req, res, (err) => {
      if (err) return next(err)
      try {
        if (opts.allowZip) for (const f of collectFiles(req)) f.__allowZip = true
        verifyImageOrPdfFiles(req)
        return next()
      } catch (e) {
        return next(e)
      }
    })
  return {
    single: (...a) => wrap(instance.single(...a)),
    array: (...a) => wrap(instance.array(...a)),
    fields: (...a) => wrap(instance.fields(...a)),
    any: () => wrap(instance.any()),
    none: () => instance.none(),
  }
}

/** A path segment taken from the URL (ids, station ids): letters, digits, _ and - only. */
export function safeSegment(value, { maxLength = 64 } = {}) {
  const s = String(value ?? '').trim()
  if (!s || s.length > maxLength || !/^[A-Za-z0-9_-]+$/.test(s)) return null
  return s
}

export function badRequest(message = 'Invalid request') {
  const err = new Error(message)
  err.status = 400
  return err
}

/** Zip-bomb guard for archives opened with adm-zip. */
export function assertZipWithinLimits(zip, { maxEntries = 5000, maxTotalBytes = 2 * 1024 * 1024 * 1024 } = {}) {
  const entries = zip.getEntries()
  if (entries.length > maxEntries) throw badRequest('Archive has too many files')
  let total = 0
  for (const e of entries) {
    const size = Number(e?.header?.size || 0)
    const csize = Number(e?.header?.compressedSize || 0)
    total += size
    if (total > maxTotalBytes) throw badRequest('Archive is too large when extracted')
    if (csize > 0 && size / csize > 200 && size > 50 * 1024 * 1024) throw badRequest('Archive compression ratio is suspicious')
  }
  return entries
}
