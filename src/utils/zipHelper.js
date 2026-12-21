const zlib = require('zlib');

/**
 * Extract UTF-8 text contents of .json / .txt files from a standard ZIP Buffer.
 * Supports Store (method 0) and Deflate (method 8) using Node's built-in zlib.
 */
function extractTextFilesFromZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Invalid ZIP file');
  }

  // Locate End of Central Directory (EOCD: 0x06054b50)
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('ZIP End of Central Directory not found');
  }

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + 46 > buf.length) {
    throw new Error('Corrupt ZIP central directory');
  }

  const files = [];
  let pos = cdOffset;
  for (let idx = 0; idx < cdCount && pos + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;

    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const fileName = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;

    if (!fileName || fileName.endsWith('/') || fileName.startsWith('__MACOSX/')) {
      continue;
    }
    const lower = fileName.toLowerCase();
    if (!lower.endsWith('.json') && !lower.endsWith('.txt')) {
      continue;
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const compSlice = buf.subarray(dataStart, dataEnd);
    let raw;
    if (method === 0) {
      raw = compSlice;
    } else if (method === 8) {
      raw = zlib.inflateRawSync(compSlice);
    } else {
      continue;
    }
    files.push({
      name: fileName,
      content: raw.toString('utf8'),
    });
  }

  return files;
}

/**
 * Parse all account JSON objects from text (single JSON object, array, NDJSON, or concatenated objects).
 */
function parseSessionEntries(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/,\s*([}\]])/g, '$1')
    .trim();
  if (!cleaned) return [];

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed.filter((x) => x && typeof x === 'object');
    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.accounts)) return parsed.accounts.filter((x) => x && typeof x === 'object');
      return [parsed];
    }
  } catch (e) {}

  const out = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        try {
          const obj = JSON.parse(cleaned.slice(start, i + 1));
          if (obj && typeof obj === 'object') out.push(obj);
        } catch (e) {}
        start = -1;
      }
    }
  }
  return out;
}

module.exports = { extractTextFilesFromZip, parseSessionEntries };
