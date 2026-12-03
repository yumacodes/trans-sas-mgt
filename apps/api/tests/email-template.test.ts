import { describe, expect, it } from 'vitest';
import { bodyHtml, renderEmailHtml } from '../src/services/email-template';

const brand = {
  name: 'Trans-SAS Trading & Mfg. Co. Ltd.',
  tagline: 'Medical equipment',
  address: 'Abossey Okai, Accra, Ghana',
  phone: '024 000 0000',
  email: 'sales@trans-sas.com',
  website: 'www.trans-sas.com',
};

describe('branded email layout', () => {
  it('keeps paragraphs, turns "- " lines into a list and escapes the text', () => {
    const html = bodyHtml('Dear <Ama>,\n\n- Bed: 2\n- Lamp: 1\n\nVisit https://trans-sas.com or write to sales@trans-sas.com.');
    expect(html).toContain('Dear &lt;Ama&gt;,');
    expect(html).toContain('<li style="margin:0 0 6px">Bed: 2</li>');
    expect(html).toContain('href="https://trans-sas.com"');
    expect(html).toContain('href="mailto:sales@trans-sas.com"');
    expect(html).not.toContain('<Ama>');
  });

  it('shows the company header, the attached files and the contact footer', () => {
    const html = renderEmailHtml({
      subject: 'Proforma PF-2026-00010',
      text: 'Please find the proforma attached.',
      attachments: [{ filename: 'PF-2026-00010.pdf', size: 52_000 }],
      brand,
    });
    expect(html).toContain('cid:brand-logo@trans-sas');
    expect(html).toContain('Trans-SAS Trading &amp; Mfg. Co. Ltd.');
    expect(html).toContain('PF-2026-00010.pdf');
    expect(html).toContain('51 KB');
    expect(html).toContain('href="https://www.trans-sas.com"');
    expect(html).toContain('Abossey Okai, Accra, Ghana');
  });

  it('leaves out the files section when nothing is attached', () => {
    const html = renderEmailHtml({ subject: 's', text: 'Hello', attachments: [], brand });
    expect(html).not.toContain('Attached file');
  });
});
