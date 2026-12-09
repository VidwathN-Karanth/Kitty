// File converter for the island's Convert page: images to any image format (or into a PDF), Word to PDF, PDF to Word.
// Images: sharp (libvips, off the main thread). BMP and ICO are written here; BMP, ICO and HEIC are read with
// Windows' own decoders. Documents: Microsoft Word when installed (its own converter, best result), else LibreOffice,
// else (Word to PDF only) a built-in page render. The job lives here, so it survives the island closing.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const { app, BrowserWindow } = require('electron')

const LINUX = process.platform === 'linux'
let sharpLib
const sharp = (...a) => (sharpLib ??= require('sharp'))(...a) // native, loaded on first use

// ---------- formats ----------
const IMAGES_OUT = ['png', 'jpg', 'webp', 'avif', 'gif', 'tiff', 'bmp', 'ico']
const KIND = { png: 'image', jpg: 'image', webp: 'image', avif: 'image', gif: 'image', tiff: 'image', bmp: 'image', ico: 'image', heic: 'image', svg: 'image', pdf: 'pdf', docx: 'word', doc: 'word', odt: 'word', rtf: 'word',
  pptx: 'slides', ppt: 'slides', pps: 'slides', ppsx: 'slides', potx: 'slides', pot: 'slides', odp: 'slides' }
const SLIDES_OUT = ['pptx', 'ppt', 'odp']
const EXT = { jpeg: 'jpg', jpe: 'jpg', jfif: 'jpg', tif: 'tiff', heif: 'heic', hif: 'heic' }
// what a format can become
function targets(from) {
  const k = KIND[from]
  if (k === 'image') return [...IMAGES_OUT.filter((f) => f !== from), 'pdf']
  if (k === 'pdf') return ['docx', ...SLIDES_OUT]
  if (k === 'slides') return ['pdf', ...SLIDES_OUT].filter((f) => f !== from)
  if (k === 'word') return from === 'docx' ? ['pdf'] : ['pdf', 'docx']
  return []
}

// The real format from the file's first bytes (a renamed file is still found out); the extension only as a last word
function detect(file) {
  let b
  try { const fd = fs.openSync(file, 'r'); b = Buffer.alloc(4096); b = b.subarray(0, fs.readSync(fd, b, 0, 4096, 0)); fs.closeSync(fd) } catch { return null }
  const s = (o, n) => b.toString('latin1', o, o + n)
  const ext = path.extname(file).slice(1).toLowerCase()
  const byExt = KIND[EXT[ext] ?? ext] ? (EXT[ext] ?? ext) : null
  if (b.length < 4) return byExt
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (s(0, 4) === 'GIF8') return 'gif'
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'webp'
  if (s(0, 2) === 'BM' && b.length > 26) return 'bmp'
  if (b.readUInt32BE(0) === 0x00000100) return 'ico'
  if (s(0, 4) === 'II*\0' || s(0, 4) === 'MM\0*') return 'tiff'
  if (s(4, 4) === 'ftyp') { // HEIF family: the brands say AVIF or HEIC
    const brands = s(8, Math.min(64, b.length - 8))
    if (/avi[fs]/.test(brands)) return 'avif'
    if (/hei[cxms]|hev[cx]|mif1|msf1/.test(brands)) return 'heic'
  }
  if (s(0, 5) === '%PDF-') return 'pdf'
  if (s(0, 4) === 'PK\x03\x04') return ['docx', 'odt', 'pptx', 'ppsx', 'potx', 'odp'].includes(byExt) ? byExt : b.includes('word/') ? 'docx' : b.includes('ppt/') ? 'pptx'
    : b.includes('opendocument.text') ? 'odt' : b.includes('opendocument.presentation') ? 'odp' : byExt
  if (b.readUInt32BE(0) === 0xd0cf11e0) return ['doc', 'ppt', 'pps', 'pot'].includes(byExt) ? byExt : 'doc' // old Office files share one container
  if (s(0, 5) === '{\\rtf') return 'rtf'
  if (/<svg[\s>]/i.test(s(0, b.length))) return 'svg'
  return byExt
}

// ---------- images ----------
// BMP and ICO are read here (sharp can't), on Windows and Linux alike: to RGBA, handed to sharp as raw pixels.
// Uncompressed BMPs of 1, 4, 8, 16, 24 and 32 bits (with or without colour masks): what cameras, Paint and apps write.
function readDib(b, o, dataAt, ico) {
  const hs = b.readUInt32LE(o), w = b.readInt32LE(o + 4), rawH = b.readInt32LE(o + 8), bpp = b.readUInt16LE(o + 14), comp = hs >= 16 ? b.readUInt32LE(o + 16) : 0
  const h = Math.abs(ico ? rawH / 2 : rawH), topDown = rawH < 0
  if (comp !== 0 && comp !== 3 && comp !== 6) throw new Error('compressed BMP')
  let masks = null
  if (comp === 3 || comp === 6) masks = hs >= 52 ? [b.readUInt32LE(o + 40), b.readUInt32LE(o + 44), b.readUInt32LE(o + 48), hs >= 56 ? b.readUInt32LE(o + 52) : 0] : [b.readUInt32LE(o + hs), b.readUInt32LE(o + hs + 4), b.readUInt32LE(o + hs + 8), 0]
  else if (bpp === 16) masks = [0x7c00, 0x03e0, 0x001f, 0]
  const palAt = o + hs + (comp === 3 && hs === 40 ? 12 : 0), colors = bpp <= 8 ? (b.readUInt32LE(o + 32) || 1 << bpp) : 0
  if (dataAt == null) dataAt = palAt + colors * 4
  const ch = (v, m) => { if (!m) return 255; let s = 0; while (!((m >>> s) & 1)) s++; const max = m >>> s; return Math.round((((v & m) >>> s) * 255) / max) }
  const stride = Math.ceil((w * bpp) / 32) * 4, out = Buffer.alloc(w * h * 4)
  let anyAlpha = false
  for (let y = 0; y < h; y++) {
    const row = dataAt + (topDown ? y : h - 1 - y) * stride
    for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4
      if (bpp <= 8) {
        const i = (b[row + ((x * bpp) >> 3)] >> (8 - bpp - ((x * bpp) & 7))) & ((1 << bpp) - 1), p = palAt + i * 4
        out[d] = b[p + 2]; out[d + 1] = b[p + 1]; out[d + 2] = b[p]; out[d + 3] = 255
      } else if (bpp === 24) { const p = row + x * 3; out[d] = b[p + 2]; out[d + 1] = b[p + 1]; out[d + 2] = b[p]; out[d + 3] = 255 }
      else {
        const v = bpp === 16 ? b.readUInt16LE(row + x * 2) : b.readUInt32LE(row + x * 4)
        if (masks) { out[d] = ch(v, masks[0]); out[d + 1] = ch(v, masks[1]); out[d + 2] = ch(v, masks[2]); out[d + 3] = masks[3] ? ch(v, masks[3]) : 255 }
        else { out[d] = (v >>> 16) & 255; out[d + 1] = (v >>> 8) & 255; out[d + 2] = v & 255; out[d + 3] = v >>> 24 }
      }
      if (out[d + 3]) anyAlpha = true
    }
  }
  // a 32-bit BMP whose alpha is all 0 means "no alpha" (most apps write it that way)
  if (bpp === 32 && !masks?.[3] && !anyAlpha) for (let d = 3; d < out.length; d += 4) out[d] = 255
  // icons: 1-bit AND mask after the pixels marks the see-through ones
  if (ico && bpp < 32) {
    const mStride = Math.ceil(w / 32) * 4, mAt = dataAt + stride * h
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const m = b[mAt + (h - 1 - y) * mStride + (x >> 3)]
      if (m !== undefined && (m >> (7 - (x & 7))) & 1) out[(y * w + x) * 4 + 3] = 0
    }
  }
  return { data: out, width: w, height: h }
}
const rawImage = ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
function readBmp(file) { const b = fs.readFileSync(file); return rawImage(readDib(b, 14, b.readUInt32LE(10), false)) }
// an icon holds several sizes: the biggest one, PNG inside as it is, else its bitmap
function readIco(file) {
  const b = fs.readFileSync(file), n = b.readUInt16LE(4)
  let best = null
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16, w = b[e] || 256, size = b.readUInt32LE(e + 8), at = b.readUInt32LE(e + 12)
    if (!best || w > best.w) best = { w, at, size }
  }
  if (!best) throw new Error('empty icon')
  const img = b.subarray(best.at, best.at + best.size)
  return img[0] === 0x89 && img[1] === 0x50 ? Promise.resolve(Buffer.from(img)) : rawImage(readDib(img, 0, null, true))
}
// HEIC and anything else sharp can't read: Windows' own decoders, or libheif's heif-convert on Linux. Out comes a PNG.
async function decodeOther(file) {
  const tmp = path.join(os.tmpdir(), `kitty-convert-${process.pid}-${Date.now()}.png`)
  try {
    if (LINUX) await run(heifConvert(), [file, tmp], 60000)
    else await ps(['wic', file, tmp], 60000)
    return fs.readFileSync(tmp)
  } catch (e) {
    const heic = /heic|heif|hif$/i.test(file)
    throw new Error(LINUX ? (heic ? 'Reading HEIC photos needs libheif (install the "libheif-examples" package)' : 'This image can\'t be read here')
      : heic ? 'Windows can\'t read this HEIC photo (install "HEVC Video Extensions" from the Microsoft Store)' : 'Windows couldn\'t read this image')
  } finally { fs.rmSync(tmp, { force: true }) }
}
const heifConvert = () => ['/usr/bin/heif-convert', '/usr/local/bin/heif-convert', '/usr/bin/heif-dec'].find((p) => fs.existsSync(p)) ?? 'heif-convert'
function run(cmd, args, timeout) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { windowsHide: true })
    const t = setTimeout(() => { p.kill(); fail(new Error('Took too long')) }, timeout)
    p.on('error', (e) => { clearTimeout(t); fail(e) })
    p.on('close', (code) => { clearTimeout(t); code === 0 ? ok() : fail(new Error('exit ' + code)) })
  })
}
async function source(file, from) {
  if (['png', 'jpg', 'webp', 'avif', 'gif', 'tiff', 'svg'].includes(from)) return file
  if (from === 'bmp' || from === 'ico') {
    try { return await (from === 'bmp' ? readBmp(file) : readIco(file)) }
    catch (e) { if (LINUX) throw new Error(`This ${from.toUpperCase()} can't be read (${e.message})`) } // Windows: its own decoder has a go
  }
  return decodeOther(file)
}
// 24-bit BMP (the kind every app opens), bottom-up rows padded to 4 bytes
function bmp(rgb, w, h) {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size)
  b.write('BM', 0, 'latin1'); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14)
  b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28)
  b.writeUInt32LE(row * h, 34); b.writeInt32LE(2835, 38); b.writeInt32LE(2835, 42) // 72 dpi
  for (let y = 0; y < h; y++) {
    const o = 54 + (h - 1 - y) * row
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; b[o + x * 3] = rgb[i + 2]; b[o + x * 3 + 1] = rgb[i + 1]; b[o + x * 3 + 2] = rgb[i] }
  }
  return b
}
// ICO with PNG images inside (Windows Vista and later), several sizes so it looks sharp everywhere
function ico(pngs, sizes) {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  let off = head.length
  pngs.forEach((p, i) => {
    const e = 6 + 16 * i, s = sizes[i] >= 256 ? 0 : sizes[i]
    head[e] = s; head[e + 1] = s; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(p.length, e + 8); head.writeUInt32LE(off, e + 12); off += p.length
  })
  return Buffer.concat([head, ...pngs])
}
async function image(file, from, to) {
  try { return await encode(file, from, to) }
  catch (e) { throw /unsupported image|input buffer|corrupt|premature end|not a known|bad seek|improper/i.test(e.message) ? new Error(`This doesn't look like a real ${from.toUpperCase()} (pick another type under From)`) : e }
}
async function encode(file, from, to) {
  const input = await source(file, from)
  const animated = ['gif', 'webp'].includes(from) && ['gif', 'webp'].includes(to) // keep the animation
  const img = () => sharp(input, { animated, density: from === 'svg' ? 300 : undefined }).rotate() // camera orientation applied
  switch (to) {
    case 'png': return img().png().toBuffer()
    case 'jpg': return img().flatten({ background: '#ffffff' }).jpeg({ quality: 92, mozjpeg: true }).toBuffer()
    case 'webp': return img().webp({ quality: 90 }).toBuffer()
    case 'avif': return img().avif({ quality: 60 }).toBuffer()
    case 'gif': return img().gif().toBuffer()
    case 'tiff': return img().tiff({ compression: 'lzw' }).toBuffer()
    case 'bmp': {
      const { data, info } = await img().flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
      return bmp(data, info.width, info.height)
    }
    case 'ico': {
      const sizes = [16, 32, 48, 256]
      return ico(await Promise.all(sizes.map((s) => img().resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer())), sizes)
    }
  }
  throw new Error(`Can't make ${to.toUpperCase()} from an image`)
}

// ---------- PDFs made by Chromium (images into a PDF; Word to PDF without Word) ----------
async function printPdf(html, dir) {
  const page = path.join(dir, 'page.html')
  fs.writeFileSync(page, html)
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
  try {
    await w.loadFile(page) // resolves after the images have loaded
    return await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' }, preferCSSPageSize: true })
  } finally { w.destroy() }
}
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kitty-convert-'))
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
// one image per A4 page, as big as fits, portrait or landscape to suit it
async function imagesToPdf(items) {
  const dir = tempDir()
  try {
    const pages = []
    for (const [i, it] of items.entries()) {
      const input = await source(it.path, it.from)
      const s = sharp(input, { density: it.from === 'svg' ? 300 : undefined }).rotate()
      const m = await sharp(await s.clone().png().toBuffer()).metadata()
      const name = `${i}.${m.hasAlpha ? 'png' : 'jpg'}`
      await (m.hasAlpha ? s.png() : s.flatten({ background: '#fff' }).jpeg({ quality: 92 })).toFile(path.join(dir, name))
      pages.push({ name, wide: m.width > m.height })
    }
    const css = '@page { size: A4; margin: 0 } @page wide { size: A4 landscape; margin: 0 } html, body { margin: 0 } ' +
      '.p { width: 210mm; height: 297mm; display: flex; align-items: center; justify-content: center; break-after: page; overflow: hidden } ' +
      '.p.w { page: wide; width: 297mm; height: 210mm } img { max-width: calc(100% - 20mm); max-height: calc(100% - 20mm); object-fit: contain }'
    const html = `<!doctype html><meta charset="utf-8"><style>${css}</style>` + pages.map((p) => `<div class="p${p.wide ? ' w' : ''}"><img src="${p.name}"></div>`).join('')
    return await printPdf(html, dir)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
async function wordToPdfBuiltIn(file) {
  const { value } = await require('mammoth').convertToHtml({ path: file })
  const dir = tempDir()
  try {
    const css = '@page { size: A4; margin: 22mm 20mm } body { font: 11pt/1.45 Calibri, "Segoe UI", Arial, sans-serif; color: #111 } ' +
      'h1, h2, h3 { line-height: 1.2 } table { border-collapse: collapse; margin: 6pt 0 } td, th { border: 1px solid #999; padding: 4pt 6pt; vertical-align: top } img { max-width: 100% }'
    return await printPdf(`<!doctype html><meta charset="utf-8"><style>${css}</style>${value}`, dir)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

// ---------- Word and LibreOffice ----------
const helper = path.join(__dirname, 'convert.ps1').replace('app.asar', 'app.asar.unpacked') // PowerShell can't read inside the asar
function ps(args, timeout, onLine) {
  return new Promise((ok, fail) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', helper, ...args], { windowsHide: true })
    let out = '', err = '', buf = ''
    const t = setTimeout(() => { p.kill(); fail(new Error('Took too long')) }, timeout)
    p.stdout.setEncoding('utf8')
    p.stdout.on('data', (d) => { out += d; buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onLine?.(l) } })
    p.stderr.on('data', (d) => { err += d })
    p.on('error', (e) => { clearTimeout(t); fail(e) })
    p.on('close', (code) => { clearTimeout(t); code === 0 ? ok(out) : fail(new Error(err.trim().split('\n')[0] || 'Failed')) })
  })
}
let word, powerpoint // are Microsoft Word / PowerPoint installed? (asked once)
const hasWord = () => (word ??= !LINUX && ps(['hasword'], 20000).then((o) => o.trim() === 'yes').catch(() => false))
const hasPowerPoint = () => (powerpoint ??= !LINUX && ps(['hasppt'], 20000).then((o) => o.trim() === 'yes').catch(() => false))

// ---------- PDF pages as pictures (for PDF to PowerPoint without LibreOffice) ----------
// Windows' own PDF engine, or pdftoppm (poppler) on Linux: [{ file, w, h }] with w, h in points
const pdftoppm = () => ['/usr/bin/pdftoppm', '/usr/local/bin/pdftoppm'].find((p) => fs.existsSync(p)) ?? null
async function pdfPages(file, dir) {
  const pages = []
  if (!LINUX) {
    await ps(['pdfpages', file, dir], 300000, (l) => { try { const m = JSON.parse(l); if (m.page) pages.push({ file: path.join(dir, `page-${m.page}.png`), w: m.w, h: m.h }) } catch {} })
    return pages
  }
  if (!pdftoppm()) throw new Error('PDF to PowerPoint needs LibreOffice, or poppler-utils for pictures of the pages')
  await run(pdftoppm(), ['-png', '-r', '150', file, path.join(dir, 'page')], 300000)
  const files = fs.readdirSync(dir).filter((f) => /^page-\d+\.png$/.test(f)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)))
  for (const f of files) { const m = await sharp(path.join(dir, f)).metadata(); pages.push({ file: path.join(dir, f), w: (m.width * 72) / 150, h: (m.height * 72) / 150 }) }
  return pages
}
// one slide per page, the page as a sharp picture (looks the same; the text isn't editable). The slides take the
// first page's shape; a page of another shape sits in the middle of its slide.
async function pdfToPptx(file) {
  const dir = tempDir()
  try {
    const pages = await pdfPages(file, dir)
    if (!pages.length) throw new Error('This PDF has no pages')
    const Pptx = require('pptxgenjs'), pres = new Pptx()
    const W = 10, H = Math.round((W * pages[0].h * 1000) / pages[0].w) / 1000 // inches
    pres.defineLayout({ name: 'PDF', width: W, height: H }); pres.layout = 'PDF'
    for (const pg of pages) {
      const img = await sharp(pg.file).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer()
      const k = Math.min(W / pg.w, H / pg.h), w = pg.w * k, h = pg.h * k
      pres.addSlide().addImage({ data: 'image/jpeg;base64,' + img.toString('base64'), x: (W - w) / 2, y: (H - h) / 2, w, h })
    }
    return await pres.write({ outputType: 'nodebuffer' })
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
function soffice() {
  const c = LINUX ? ['/usr/bin/soffice', '/usr/bin/libreoffice', '/usr/local/bin/soffice', '/snap/bin/libreoffice', '/opt/libreoffice/program/soffice']
    : [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((d) => path.join(d, 'LibreOffice', 'program', 'soffice.exe'))
  return c.find((p) => fs.existsSync(p)) ?? null
}
function libreOffice(file, to) {
  const exe = soffice()
  if (!exe) return null
  const dir = tempDir()
  // a PDF opens in Writer (for Word) or Impress (for slides, with editable text boxes)
  const pdfIn = detect(file) === 'pdf' ? (to === 'docx' ? ['--infilter=writer_pdf_import'] : SLIDES_OUT.includes(to) ? ['--infilter=impress_pdf_import'] : []) : []
  const as = { pdf: 'pdf', docx: 'docx:MS Word 2007 XML', pptx: 'pptx:Impress MS PowerPoint 2007 XML', ppt: 'ppt:MS PowerPoint 97', odp: 'odp' }[to]
  const args = ['--headless', '--norestore', '--nolockcheck', ...pdfIn, '--convert-to', as, '--outdir', dir, file]
  return new Promise((ok, fail) => {
    const p = spawn(exe, args, { windowsHide: true })
    const t = setTimeout(() => { p.kill(); fail(new Error('Took too long')) }, 180000)
    p.on('error', (e) => { clearTimeout(t); fail(e) })
    p.on('close', () => {
      clearTimeout(t)
      const made = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.' + to))
      if (!made) { fs.rmSync(dir, { recursive: true, force: true }); return fail(new Error('LibreOffice couldn\'t convert it')) }
      const buf = fs.readFileSync(path.join(dir, made)); fs.rmSync(dir, { recursive: true, force: true }); ok(buf)
    })
  })
}

// ---------- output files ----------
function outPath(src, ext, dir) {
  const base = path.join(dir, path.parse(src).name)
  let p = `${base}.${ext}`
  for (let i = 1; fs.existsSync(p); i++) p = `${base} (${i}).${ext}`
  return p
}
// next to the original; if that folder can't be written to, into Downloads
function save(src, ext, buf, nameFrom = src) {
  try { const p = outPath(nameFrom, ext, path.dirname(src)); fs.writeFileSync(p, buf, { flag: 'wx' }); return p }
  catch (e) { if (!['EACCES', 'EPERM', 'EROFS'].includes(e.code)) throw e }
  const p = outPath(nameFrom, ext, app.getPath('downloads')); fs.writeFileSync(p, buf, { flag: 'wx' }); return p
}

// ---------- the job ----------
let state = { files: [], from: 'auto', to: null, combine: true, running: false, results: {} }
let push = () => {}
// What the page shows: the job, plus what all the files can become (only formats every one of them can turn into)
// and the format they share when they all have the same one (that is what "From" shows when left on auto).
const ORDER = [...IMAGES_OUT, 'pdf', 'docx', ...SLIDES_OUT]
function view() {
  // a file that already is the target just stays as it is, so with mixed files their own formats count too
  const froms = state.files.map(fmtOf).filter(Boolean)
  const sets = froms.map((f) => [...targets(f), f])
  const toOptions = sets.length ? ORDER.filter((t) => sets.every((s) => s.includes(t)) && !froms.every((f) => f === t)) : []
  const formats = [...new Set(state.files.map((f) => f.format))]
  return { ...state, toOptions, detected: formats.length === 1 ? formats[0] : null, mixed: formats.length > 1 }
}
const set = (p) => {
  state = { ...state, ...p }
  if (state.to && !view().toOptions.includes(state.to)) state = { ...state, to: null } // no longer possible: pick again
  const only = view().toOptions
  if (!state.to && only.length === 1 && !state.running) state = { ...state, to: only[0] } // only one thing they can become: picked already
  push(view())
}
const result = (file, r) => set({ results: { ...state.results, [file]: r } })
const fmtOf = (f) => (state.from === 'auto' ? f.format : state.from)

function add(paths) {
  if (state.running) return
  const have = new Set(state.files.map((f) => f.path))
  const files = [...state.files]
  for (const p of [].concat(paths)) {
    if (typeof p !== 'string' || have.has(p)) continue
    let st; try { st = fs.statSync(p) } catch { continue }
    if (!st.isFile()) continue
    files.push({ path: p, name: path.basename(p), size: st.size, format: detect(p) }); have.add(p)
  }
  set({ files, results: {} })
}

async function run() {
  if (state.running || !state.to || !state.files.length) return
  const to = state.to
  set({ running: true, results: Object.fromEntries(state.files.map((f) => [f.path, { status: 'waiting' }])) })
  const items = state.files.map((f) => ({ ...f, from: fmtOf(f) }))
  const ok = (it) => it.from && targets(it.from).includes(to)
  for (const it of items) {
    if (it.from === to) result(it.path, { status: 'skip', error: `Already ${to.toUpperCase()}` })
    else if (!ok(it)) result(it.path, { status: 'error', error: it.from ? `A ${it.from.toUpperCase()} can't become ${to.toUpperCase()}` : 'Unknown file type' })
  }
  const todo = items.filter(ok)
  const done = (it, buf, nameFrom) => result(it.path, { status: 'done', out: save(it.path, to === 'jpg' ? 'jpg' : to, buf, nameFrom) })
  const fail = (it, e) => result(it.path, { status: 'error', error: e.message || String(e) })
  try {
    // images (and images into one PDF)
    const imgs = todo.filter((it) => KIND[it.from] === 'image')
    if (to === 'pdf' && state.combine && imgs.length > 1) {
      imgs.forEach((it) => result(it.path, { status: 'working' }))
      try {
        const buf = await imagesToPdf(imgs)
        const out = save(imgs[0].path, 'pdf', buf, path.join(path.dirname(imgs[0].path), `${path.parse(imgs[0].path).name} and ${imgs.length - 1} more`))
        imgs.forEach((it) => result(it.path, { status: 'done', out }))
      } catch (e) { imgs.forEach((it) => fail(it, e)) }
    } else {
      for (const it of imgs) {
        result(it.path, { status: 'working' })
        try { done(it, to === 'pdf' ? await imagesToPdf([it]) : await image(it.path, it.from, to)) } catch (e) { fail(it, e) }
      }
    }
    // Word and PowerPoint: one session for all the files, each given a fresh-named copy (a file it once choked on
    // would make it ask "open it anyway?", a dialog nobody can see; odd characters in names can't trip it either)
    const office = async (mode, name, list, fmt) => {
      const dir = tempDir()
      const jobs = list.map((it, i) => {
        const src = it.src ?? it.path, copy = path.join(dir, `in-${i}${path.extname(src) || '.' + it.from}`)
        fs.copyFileSync(src, copy)
        return { id: i, in: copy, out: path.join(dir, `${i}.${to}`), fmt }
      })
      const jobFile = path.join(dir, 'jobs.json')
      fs.writeFileSync(jobFile, JSON.stringify(jobs))
      list.forEach((it) => result(it.path, { status: 'working' }))
      let pid = null // the hidden Word / PowerPoint started for this run
      try {
        await ps([mode, jobFile], 120000 + list.length * 180000, (line) => {
          try {
            const m = JSON.parse(line), it = list[m.id]
            if (m.pid) pid = m.pid
            if (!it) return
            if (m.ok && fs.existsSync(jobs[m.id].out)) done(it, fs.readFileSync(jobs[m.id].out))
            else fail(it, new Error(m.error ? `${name}: ${m.error}` : `${name} couldn't convert it`))
          } catch {}
        })
      } catch (e) {
        if (pid) try { process.kill(pid) } catch {} // stuck: don't leave it running
        list.forEach((it) => { if (state.results[it.path]?.status === 'working') fail(it, e) })
      } finally { fs.rmSync(dir, { recursive: true, force: true }) }
    }
    const libre = async (list, last) => {
      for (const it of list) {
        result(it.path, { status: 'working' })
        try { const lo = libreOffice(it.path, to); if (lo) done(it, await lo); else await last(it) } catch (e) { fail(it, e) }
      }
    }

    // documents: Word, else LibreOffice, else the built-in Word to PDF
    const words = todo.filter((it) => KIND[it.from] === 'word' || (it.from === 'pdf' && to === 'docx'))
    if (words.length) {
      if (await hasWord()) await office('word', 'Word', words, to === 'pdf' ? 17 : 16)
      else await libre(words, async (it) => {
        if (to === 'pdf' && it.from === 'docx') return done(it, await wordToPdfBuiltIn(it.path))
        throw new Error(to === 'docx' ? 'PDF to Word needs Microsoft Word or LibreOffice' : `${it.from.toUpperCase()} files need Microsoft Word or LibreOffice`)
      })
    }

    // presentations: PowerPoint, else LibreOffice
    const PPT = { pdf: 32, pptx: 24, ppt: 1, odp: 35 }
    const decks = todo.filter((it) => KIND[it.from] === 'slides')
    if (decks.length) {
      if (await hasPowerPoint()) await office('ppt', 'PowerPoint', decks, PPT[to])
      else await libre(decks, async () => { throw new Error('Presentations need Microsoft PowerPoint or LibreOffice') })
    }

    // PDF to slides: LibreOffice gives editable text; without it, each page becomes a slide picture (PPTX), and
    // PowerPoint saves that as PPT or ODP
    const pdfs = todo.filter((it) => it.from === 'pdf' && SLIDES_OUT.includes(to))
    if (pdfs.length) {
      if (soffice()) await libre(pdfs, () => {})
      else {
        const viaPpt = []
        const tmp = tempDir()
        try {
          for (const [i, it] of pdfs.entries()) {
            result(it.path, { status: 'working' })
            try {
              const pptx = await pdfToPptx(it.path)
              if (to === 'pptx') done(it, pptx)
              else { const src = path.join(tmp, `${i}.pptx`); fs.writeFileSync(src, pptx); viaPpt.push({ ...it, src, from: 'pptx' }) }
            } catch (e) { fail(it, e) }
          }
          if (viaPpt.length) {
            if (await hasPowerPoint()) await office('ppt', 'PowerPoint', viaPpt, PPT[to])
            else viaPpt.forEach((it) => fail(it, new Error(`${to.toUpperCase()} needs PowerPoint or LibreOffice (PPTX works without)`)))
          }
        } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
      }
    }
  } finally { set({ running: false }) }
}

module.exports = {
  start: (onState) => { push = onState },
  get: () => view(),
  add,
  remove: (p) => { if (!state.running) set({ files: state.files.filter((f) => f.path !== p), results: {} }) },
  clear: () => { if (!state.running) set({ files: [], results: {}, from: 'auto' }) },
  set: (p) => { if (!state.running) set({ ...(p.from !== undefined && { from: p.from }), ...(p.to !== undefined && { to: p.to }), ...(p.combine !== undefined && { combine: !!p.combine }), results: {} }) },
  run,
  // only files this job made can be opened or shown
  isOutput: (p) => Object.values(state.results).some((r) => r.out === p),
  FROM: Object.keys(KIND), targets, detect,
  _image: image, // for tools/convert.check.js
}
