// No startup splash in the Android app (the system shows its own). A blocking file, not an
// inline script (the CSP allows only 'self' scripts), so it runs before the splash paints.
if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add("no-splash");
