import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// A test file may ask for Node instead of jsdom (the client-folder build test): no page, no shims.
if (typeof window !== 'undefined') {
  // jsdom does not implement scrolling; the router calls it on navigation.
  vi.stubGlobal('scrollTo', vi.fn());

  // jsdom does not implement scrollIntoView; the navigation row scrolls focused entries into view.
  Element.prototype.scrollIntoView = vi.fn();

  // jsdom has no modal <dialog>. Emulate showModal/close (open attribute, `close` event) so the
  // kit's Dialog can be tested; focus trapping and Escape are the browser's job and are covered by the e2e.
  if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
}
