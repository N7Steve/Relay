import { MAX_ATTACHMENTS, attachmentProblem, fileSize } from './transaction-attachments';

describe('transaction attachments', () => {
  const file = (name: string, type: string, size: number) => ({ name, type, size });

  it('accepts images and PDFs up to 10 MB', () => {
    expect(attachmentProblem(file('ticket.jpg', 'image/jpeg', 2048), 0)).toBeNull();
    expect(attachmentProblem(file('factura.pdf', 'application/pdf', 10 * 1024 * 1024), 9)).toBeNull();
  });

  it('explains what cannot be attached', () => {
    expect(attachmentProblem(file('notas.txt', 'text/plain', 10), 0)).toContain('solo se admiten');
    expect(attachmentProblem(file('scan.pdf', 'application/pdf', 10 * 1024 * 1024 + 1), 0)).toContain('10 MB');
    expect(attachmentProblem(file('otro.png', 'image/png', 10), MAX_ATTACHMENTS)).toContain('como mucho');
  });

  it('formats sizes', () => {
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(2048)).toBe('2 KB');
    expect(fileSize(1.5 * 1024 * 1024)).toBe('1,5 MB');
  });
});
