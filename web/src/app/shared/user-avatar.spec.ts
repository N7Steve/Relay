import { TestBed } from '@angular/core/testing';
import { UserAvatar } from './user-avatar';

function render(src: string | null) {
  const fixture = TestBed.createComponent(UserAvatar);
  fixture.componentRef.setInput('src', src);
  fixture.componentRef.setInput('initials', 'ED');
  fixture.detectChanges();
  return fixture;
}

describe('UserAvatar', () => {
  it('shows the initials when there is no picture', () => {
    const fixture = render(null);
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.textContent.trim()).toBe('ED');
  });

  it('shows the picture and falls back to the initials if it fails to load', () => {
    const fixture = render('/api/v1/users/1/avatar?v=1');
    const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/v1/users/1/avatar?v=1');

    img.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.textContent.trim()).toBe('ED');

    // A new upload (new version) is tried again.
    fixture.componentRef.setInput('src', '/api/v1/users/1/avatar?v=2');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).not.toBeNull();
  });
});
