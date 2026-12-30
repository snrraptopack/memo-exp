/** A theme as an app for browsers keeps it: saved in `localStorage`, and set on `<html>`. */
export const showing = { theme: 'none' };

$effect(() => {
  showing.theme = localStorage.getItem('theme') ?? 'light';
  document.documentElement.style.setProperty('--text-size', '30px');
});

$effect(() => {
  localStorage.setItem('theme', showing.theme);
  document.documentElement.dataset.theme = showing.theme;
});
