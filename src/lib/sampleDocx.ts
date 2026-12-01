import JSZip from 'jszip';

function createSampleDiagramPng(): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const originX = 200;
    const originY = 230;
    const scale = 46;

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    for (let x = -4; x <= 9; x++) {
      const px = originX + x * scale;
      ctx.beginPath();
      ctx.moveTo(px, 24);
      ctx.lineTo(px, 336);
      ctx.stroke();
    }
    for (let y = -2; y <= 4; y++) {
      const py = originY - y * scale;
      ctx.beginPath();
      ctx.moveTo(24, py);
      ctx.lineTo(616, py);
      ctx.stroke();
    }

    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(24, originY);
    ctx.lineTo(616, originY);
    ctx.moveTo(originX, 24);
    ctx.lineTo(originX, 336);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '600 13px sans-serif';
    ctx.fillText('x', 604, originY - 8);
    ctx.fillText('y', originX + 8, 36);
    ctx.font = '12px monospace';
    for (let x = -2; x <= 6; x++) {
      if (x === 0) continue;
      ctx.fillText(String(x), originX + x * scale - 4, originY + 16);
    }
    for (let y = -1; y <= 4; y++) {
      if (y === 0) continue;
      ctx.fillText(String(y), originX - 20, originY - y * scale + 4);
    }

    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    let started = false;
    for (let x = -0.5; x <= 4.5; x += 0.04) {
      const y = x * x - 4 * x + 3;
      const px = originX + x * scale;
      const py = originY - y * scale;
      if (py < 24 || py > 336) continue;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    const points = [
      { x: 1, y: 0, label: 'x₁ = 1', dx: -44, dy: -12, color: '#059669' },
      { x: 3, y: 0, label: 'x₂ = 3', dx: 10, dy: -12, color: '#059669' },
      { x: 2, y: -1, label: 'Puncak (2, -1)', dx: 12, dy: 14, color: '#DC2626' },
    ];
    for (const pt of points) {
      const px = originX + pt.x * scale;
      const py = originY - pt.y * scale;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 12px sans-serif';
      ctx.fillText(pt.label, px + pt.dx, py + pt.dy);
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 14px sans-serif';
    ctx.fillText('Grafik Fungsi Kuadrat: f(x) = x² − 4x + 3', 32, 42);

    canvas.toBlob(async (blob) => {
      if (!blob) {
        resolve(new Uint8Array());
        return;
      }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/png');
  });
}

export async function buildSampleDocxBuffer(): Promise<{ buffer: ArrayBuffer; fileName: string }> {
  const zip = new JSZip();
  const pngBytes = await createSampleDiagramPng();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/grafik_parabola.png"/>
</Relationships>`
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="Heading 2"/></w:style>
</w:styles>`
  );

  zip.file(
    'word/numbering.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`
  );

  if (pngBytes.length > 0) {
    zip.file('word/media/grafik_parabola.png', pngBytes);
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Dokumen Contoh: Modul Matematika &amp; Aljabar Linear</w:t></w:r>
    </w:p>

    <w:p>
      <w:r><w:t>Dokumen ini memuat contoh </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>rumus OMML</w:t></w:r>
      <w:r><w:t>, simbol Yunani dari font Symbol (</w:t></w:r>
      <w:r><w:sym w:font="Symbol" w:char="F061"/><w:t>, </w:t><w:sym w:font="Symbol" w:char="F062"/><w:t>, </w:t><w:sym w:font="Symbol" w:char="F070"/><w:t>, </w:t><w:sym w:font="Symbol" w:char="F057"/></w:r>
      <w:r><w:t>) dan Unicode (Δ ≥ 0, ±, ∞, →), tabel berisi rumus sebaris, serta satu gambar grafik fungsi.</w:t></w:r>
    </w:p>

    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>1. Persamaan Kuadrat &amp; Rumus ABC</w:t></w:r>
    </w:p>

    <w:p>
      <w:r><w:t>Akar-akar persamaan kuadrat </w:t></w:r>
      <m:oMath>
        <m:r><m:t>a</m:t></m:r>
        <m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>
        <m:r><m:t>+bx+c=0</m:t></m:r>
      </m:oMath>
      <w:r><w:t> dengan </w:t></w:r>
      <m:oMath><m:r><m:t>a≠0</m:t></m:r></m:oMath>
      <w:r><w:t> diberikan oleh:</w:t></w:r>
    </w:p>

    <w:p>
      <m:oMathPara>
        <m:oMath>
          <m:sSub><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sub><m:r><m:t>1,2</m:t></m:r></m:sub></m:sSub>
          <m:r><m:t>=</m:t></m:r>
          <m:f>
            <m:num>
              <m:r><m:t>-b±</m:t></m:r>
              <m:rad>
                <m:radPr><m:degHide m:val="1"/></m:radPr>
                <m:deg/>
                <m:e>
                  <m:sSup><m:e><m:r><m:t>b</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>
                  <m:r><m:t>-4ac</m:t></m:r>
                </m:e>
              </m:rad>
            </m:num>
            <m:den><m:r><m:t>2a</m:t></m:r></m:den>
          </m:f>
        </m:oMath>
      </m:oMathPara>
    </w:p>

    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>2. Integral Tentu</w:t></w:r>
    </w:p>

    <w:p>
      <m:oMathPara>
        <m:oMath>
          <m:nary>
            <m:naryPr><m:chr m:val="∫"/></m:naryPr>
            <m:sub><m:r><m:t>0</m:t></m:r></m:sub>
            <m:sup><m:r><m:t>π</m:t></m:r></m:sup>
            <m:e>
              <m:func>
                <m:fName><m:r><m:t>sin</m:t></m:r></m:fName>
                <m:e><m:d><m:e><m:r><m:t>x</m:t></m:r></m:e></m:d></m:e>
              </m:func>
              <m:r><m:t> dx = 2</m:t></m:r>
            </m:e>
          </m:nary>
        </m:oMath>
      </m:oMathPara>
    </w:p>

    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>3. Matriks Transformasi &amp; Sistem Persamaan</w:t></w:r>
    </w:p>

    <w:p>
      <m:oMathPara>
        <m:oMath>
          <m:r><m:t>A = </m:t></m:r>
          <m:d>
            <m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr>
            <m:e>
              <m:m>
                <m:mr>
                  <m:e><m:func><m:fName><m:r><m:t>cos</m:t></m:r></m:fName><m:e><m:r><m:t>θ</m:t></m:r></m:e></m:func></m:e>
                  <m:e><m:r><m:t>-</m:t></m:r><m:func><m:fName><m:r><m:t>sin</m:t></m:r></m:fName><m:e><m:r><m:t>θ</m:t></m:r></m:e></m:func></m:e>
                </m:mr>
                <m:mr>
                  <m:e><m:func><m:fName><m:r><m:t>sin</m:t></m:r></m:fName><m:e><m:r><m:t>θ</m:t></m:r></m:e></m:func></m:e>
                  <m:e><m:func><m:fName><m:r><m:t>cos</m:t></m:r></m:fName><m:e><m:r><m:t>θ</m:t></m:r></m:e></m:func></m:e>
                </m:mr>
              </m:m>
            </m:e>
          </m:d>
        </m:oMath>
      </m:oMathPara>
    </w:p>

    <w:p>
      <m:oMathPara>
        <m:oMath>
          <m:d>
            <m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>
            <m:e>
              <m:eqArr>
                <m:e><m:r><m:t>2x + 3y = 13</m:t></m:r></m:e>
                <m:e><m:r><m:t>5x - y = 7</m:t></m:r></m:e>
              </m:eqArr>
            </m:e>
          </m:d>
        </m:oMath>
      </m:oMathPara>
    </w:p>

    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>4. Ringkasan Konstanta &amp; Rumus di Dalam Tabel</w:t></w:r>
    </w:p>

    <w:tbl>
      <w:tr>
        <w:trPr><w:tblHeader/></w:trPr>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Besaran / Konsep</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Simbol</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Rumus</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Deret Geometri Tak Hingga</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>S∞</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:p>
            <m:oMath>
              <m:sSub><m:e><m:r><m:t>S</m:t></m:r></m:e><m:sub><m:r><m:t>∞</m:t></m:r></m:sub></m:sSub>
              <m:r><m:t>=</m:t></m:r>
              <m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>1-r</m:t></m:r></m:den></m:f>
            </m:oMath>
          </w:p>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Limit Fundamental</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>θ → 0</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:p>
            <m:oMath>
              <m:limLow>
                <m:e><m:r><m:t>lim</m:t></m:r></m:e>
                <m:lim><m:r><m:t>θ→0</m:t></m:r></m:lim>
              </m:limLow>
              <m:f>
                <m:num><m:func><m:fName><m:r><m:t>sin</m:t></m:r></m:fName><m:e><m:r><m:t>θ</m:t></m:r></m:e></m:func></m:num>
                <m:den><m:r><m:t>θ</m:t></m:r></m:den>
              </m:f>
              <m:r><m:t>=1</m:t></m:r>
            </m:oMath>
          </w:p>
        </w:tc>
      </w:tr>
    </w:tbl>

    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>5. Ilustrasi Grafik Fungsi Kuadrat (Gambar PNG Tertanam)</w:t></w:r>
    </w:p>

    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r>
        <w:drawing>
          <wp:inline>
            <wp:extent cx="4953000" cy="2781300"/>
            <wp:docPr id="1" name="Grafik Parabola" descr="Grafik fungsi kuadrat f(x) = x^2 - 4x + 3 dengan akar x=1, x=3 dan titik puncak (2, -1)"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic>
                  <pic:blipFill>
                    <a:blip r:embed="rId1"/>
                  </pic:blipFill>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>

    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>Klik rumus mana saja di pratinjau kiri untuk menyorot dan mengedit LaTeX di panel kanan.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>Klik "Jadikan Kuis Soal" untuk langsung membuat kuis dan menyalin kode Google Apps Script.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

  zip.file('word/document.xml', documentXml);
  const buffer = await zip.generateAsync({ type: 'arraybuffer' });
  return {
    buffer,
    fileName: 'Contoh_Dokumen_Matematika.docx',
  };
}
