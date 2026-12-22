// Static mock-up only. `?lang=ar` switches text and direction, `?theme=dark` the theme,
// `?state=` shows a named state of a screen. Every string has both languages in the markup.
const params = new URLSearchParams(location.search);
const lang = params.get('lang') === 'ar' ? 'ar' : 'en';
const state = params.get('state') ?? 'default';
const all = (selector) => [...document.querySelectorAll(selector)];
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
if (lang === 'ar') {
  for (const el of all('[data-ar-value]')) el.value = el.dataset.arValue;
  for (const el of all('[data-ar]')) el.textContent = el.dataset.ar;
  for (const el of all('[data-ar-label]')) {
    el.setAttribute('aria-label', el.dataset.arLabel);
    if (el.hasAttribute('title')) el.title = el.dataset.arLabel;
    if (el.hasAttribute('placeholder')) el.placeholder = el.dataset.arLabel;
  }
}
for (const el of all('[data-state]')) el.hidden = !el.dataset.state.split(' ').includes(state);

const language = document.querySelector('.lang');
language.textContent = lang === 'ar' ? 'English' : 'العربية';
language.addEventListener('click', () => {
  if (lang === 'ar') params.delete('lang');
  else params.set('lang', 'ar');
  location.search = params.toString();
});

// A pin and its comment light up together, by pointer or keyboard.
const activate = (n) => {
  for (const el of all('[data-pin]')) el.classList.toggle('active', el.dataset.pin === n);
};
for (const el of all('[data-pin]')) {
  for (const event of ['mouseenter', 'focusin', 'click'])
    el.addEventListener(event, () => activate(el.dataset.pin));
}

// Counts filter the register on click; a second click clears the filter.
for (const button of all('.counts button')) {
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    for (const other of all('.counts button')) other.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', String(on));
    for (const row of all('[data-groups]'))
      row.hidden = on && !row.dataset.groups.split(' ').includes(button.dataset.filter);
  });
}

// Selecting a register row fills the preview.
for (const row of all('tbody tr[data-ref]')) {
  row.addEventListener('click', () => {
    for (const other of all('tbody tr[data-ref]')) other.setAttribute('aria-selected', 'false');
    row.setAttribute('aria-selected', 'true');
    for (const field of all('[data-preview]'))
      field.textContent = row.querySelector(`[data-field="${field.dataset.preview}"]`).textContent;
  });
}

// On a phone the viewer opens zoomed on the marked area, not on the whole A1 sheet.
if (matchMedia('(max-width: 767px)').matches) {
  for (const details of all('.strip')) details.open = false;
  for (const svg of all('.viewer .drawing')) svg.setAttribute('viewBox', '400 140 420 560');
  // The stamp must be readable before it is confirmed: the dialog opens on it.
  for (const svg of all('.dialog .drawing')) svg.setAttribute('viewBox', '660 560 520 280');
}

// An open dialog takes the focus and the page behind it leaves the tab order.
const dialog = document.querySelector('.scrim:not([hidden]) .dialog');
if (dialog) {
  for (const el of all('.top, .shell')) el.inert = true;
  (dialog.querySelector('.primary') ?? dialog.querySelector('button')).focus();
}

// A control that opens or closes a state of the same screen, keeping language and theme.
for (const el of all('[data-go]')) {
  el.addEventListener('click', () => {
    params.set('state', el.dataset.go);
    location.search = params.toString();
  });
}

// A field the server refused is announced as invalid, not only coloured.
for (const el of all('[data-invalid-in]'))
  if (el.dataset.invalidIn === state) el.setAttribute('aria-invalid', 'true');

// The comment button disappears once its field is open, so the field takes the focus.
for (const details of all('.item-comment')) {
  // On the click, not on load: a field that starts open must not scroll the page to itself.
  details.querySelector('summary').addEventListener('click', () => {
    requestAnimationFrame(() => details.querySelector('textarea').focus());
  });
}

// Filters are open beside a desktop register and behind a button on a phone.
if (matchMedia('(max-width: 767px)').matches)
  for (const details of all('.more-filters')) details.open = false;

// A filter field filled for the screenshot of a filtered state.
for (const el of all('[data-set-in]'))
  if (el.dataset.setIn === state) el.value = lang === 'ar' ? el.dataset.arSet : el.dataset.value;

// The explanation of a photo flag, shown open for its screenshot.
if (state === 'flag') for (const details of all('.why')) details.open = true;

// After the decision nothing is editable, so no comment is shown as being worked on.
if (state === 'stamped') for (const el of all('.comment')) el.classList.remove('active');

// A control that leads to another screen, keeping language and theme.
for (const el of all('[data-href]')) {
  el.addEventListener('click', () => {
    params.delete('state');
    location.href = `${el.dataset.href}?${params}`;
  });
}
