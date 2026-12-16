import { findSmartCutYOnCanvas } from './algorithms.js';

/**
 * Zero-dependency pure JavaScript PDF 1.4 generator with Content-Aware Smart Page Breaks.
 */

const MM_TO_PT = 72 / 25.4;

export const PAGE_SIZES_PT = {
  a4: { width: 210 * MM_TO_PT, height: 297 * MM_TO_PT },
  letter: { width: 215.9 * MM_TO_PT, height: 279.4 * MM_TO_PT }
};

function asciiOnly(str, maxLen = 110) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/[()\\]/g, (c) => `\\${c}`)
    .slice(0, maxLen);
}

export function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatUint8Arrays(arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function encodeAscii(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function buildPdfBytes(pages) {
  if (!pages || pages.length === 0) {
    throw new Error('Không có trang nào để tạo PDF.');
  }

  const objects = [];
  const pageObjIds = [];
  for (let i = 0; i < pages.length; i++) {
    pageObjIds.push(6 + i * 3);
  }

  objects.push(encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
  objects.push(
    encodeAscii(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`
    )
  );
  objects.push(
    encodeAscii('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n')
  );

  pages.forEach((p, idx) => {
    const imgId = 4 + idx * 3;
    const contentId = 5 + idx * 3;
    const pageId = 6 + idx * 3;

    const imgHeader = encodeAscii(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.imgWidth} /Height ${p.imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
    );
    const imgFooter = encodeAscii('\nendstream\nendobj\n');
    objects.push(concatUint8Arrays([imgHeader, p.jpegBytes, imgFooter]));

    const commands = [];
    if (p.headerText) {
      const safeHeader = asciiOnly(p.headerText, 120);
      const headerY = (p.pageHeightPt - 16).toFixed(2);
      commands.push(`BT /F1 8 Tf 0.42 0.45 0.50 rg 24 ${headerY} Td (${safeHeader}) Tj ET`);
    }
    commands.push(
      `q ${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${p.drawX.toFixed(2)} ${p.drawY.toFixed(2)} cm /Im0 Do Q`
    );
    const streamBytes = encodeAscii(commands.join('\n'));
    const contentHeader = encodeAscii(
      `${contentId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`
    );
    const contentFooter = encodeAscii('\nendstream\nendobj\n');
    objects.push(concatUint8Arrays([contentHeader, streamBytes, contentFooter]));

    const pageDict = `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.pageWidthPt.toFixed(2)} ${p.pageHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`;
    objects.push(encodeAscii(pageDict));
  });

  const header = encodeAscii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const chunks = [header];
  const offsets = [0];
  let cursor = header.length;

  for (const objBytes of objects) {
    offsets.push(cursor);
    chunks.push(objBytes);
    cursor += objBytes.length;
  }

  const xrefStart = cursor;
  let xref = `xref\n0 ${offsets.length}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encodeAscii(xref + trailer));

  return concatUint8Arrays(chunks);
}

export function exportCanvasToPdfBlob(
  sourceCanvas,
  {
    pageSize = 'a4',
    orientation = 'portrait',
    marginMm = 10,
    includeHeader = true,
    headerUrl = '',
    quality = 0.92,
    smartSplit = true
  } = {}
) {
  const pages = [];
  const marginPt = Math.max(0, Number(marginMm) || 0) * MM_TO_PT;
  const headerReservePt = includeHeader ? 20 : 0;

  if (pageSize === 'single') {
    const pxToPt = 0.75;
    let pageW = sourceCanvas.width * pxToPt;
    let pageH = sourceCanvas.height * pxToPt;
    const maxPt = 14000;
    if (pageW > maxPt || pageH > maxPt) {
      const ratio = Math.min(maxPt / pageW, maxPt / pageH);
      pageW *= ratio;
      pageH *= ratio;
    }

    const tmp = document.createElement('canvas');
    tmp.width = sourceCanvas.width;
    tmp.height = sourceCanvas.height;
    const ctx = tmp.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(sourceCanvas, 0, 0);

    const jpegBytes = dataUrlToUint8Array(tmp.toDataURL('image/jpeg', quality));
    pages.push({
      jpegBytes,
      imgWidth: tmp.width,
      imgHeight: tmp.height,
      pageWidthPt: pageW + marginPt * 2,
      pageHeightPt: pageH + marginPt * 2 + headerReservePt,
      drawX: marginPt,
      drawY: marginPt,
      drawW: pageW,
      drawH: pageH,
      headerText: includeHeader ? `${headerUrl}  |  ${new Date().toLocaleDateString('vi-VN')}` : ''
    });
  } else {
    const base = PAGE_SIZES_PT[pageSize] || PAGE_SIZES_PT.a4;
    const pageW = orientation === 'landscape' ? base.height : base.width;
    const pageH = orientation === 'landscape' ? base.width : base.height;

    const contentW = Math.max(100, pageW - marginPt * 2);
    const contentH = Math.max(100, pageH - marginPt * 2 - headerReservePt);

    const scalePtPerPx = contentW / sourceCanvas.width;
    const maxSlicePxH = Math.max(100, Math.floor(contentH / scalePtPerPx));

    // Pre-compute smart content-aware cut offsets so totalPages is exact
    const cutRanges = [];
    let offsetY = 0;
    while (offsetY < sourceCanvas.height) {
      let nextY = Math.min(sourceCanvas.height, offsetY + maxSlicePxH);
      if (smartSplit && nextY < sourceCanvas.height) {
        // Search strictly upward (within bottom 14% of the page) so the slice always fits contentH!
        const searchBand = Math.min(160, Math.floor(maxSlicePxH * 0.14));
        const probeCenter = nextY - Math.floor(searchBand / 2);
        const smartY = findSmartCutYOnCanvas(sourceCanvas, probeCenter, Math.floor(searchBand / 2));
        if (smartY > offsetY + 120 && smartY <= offsetY + maxSlicePxH) {
          nextY = smartY;
        }
      }
      cutRanges.push({ y: offsetY, h: Math.max(1, nextY - offsetY) });
      offsetY = nextY;
    }

    const totalPages = cutRanges.length;
    cutRanges.forEach((seg, idx) => {
      const slice = document.createElement('canvas');
      slice.width = sourceCanvas.width;
      slice.height = seg.h;
      const ctx = slice.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(sourceCanvas, 0, seg.y, sourceCanvas.width, seg.h, 0, 0, slice.width, seg.h);

      const drawW = contentW;
      const drawH = seg.h * scalePtPerPx;
      const drawX = marginPt;
      const drawY = pageH - marginPt - headerReservePt - drawH;

      const jpegBytes = dataUrlToUint8Array(slice.toDataURL('image/jpeg', quality));
      pages.push({
        jpegBytes,
        imgWidth: slice.width,
        imgHeight: slice.height,
        pageWidthPt: pageW,
        pageHeightPt: pageH,
        drawX,
        drawY,
        drawW,
        drawH,
        headerText: includeHeader
          ? `${headerUrl || 'GoFullPage Pro'}   —   Trang ${idx + 1}/${totalPages}`
          : ''
      });
    });
  }

  const pdfBytes = buildPdfBytes(pages);
  return new Blob([pdfBytes], { type: 'application/pdf' });
}
