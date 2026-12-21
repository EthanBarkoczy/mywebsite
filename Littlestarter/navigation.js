/*
 * Flourish Web Studio responsive navbar. Loaded with defer, so the HTML already exists.
 * HTML declares the button and links; CSS lays them out and draws the chevron;
 * this script only decides visibility and keeps keyboard focus usable.
 */
const menuToggle = document.querySelector('.menu-toggle');
const navigation = document.getElementById('primary-nav');
// matchMedia uses the same CSS query as the mobile navbar in style.css.
const compactLayout = window.matchMedia('(max-width: 760px)');

// aria-expanded is read by assistive tools and the CSS chevron rule. hidden
// removes the entire collapsed navigation from sight and the keyboard order.
function setMenu(open) {
    menuToggle.setAttribute('aria-expanded', String(open));
    navigation.hidden = compactLayout.matches && !open;
}

// On initial load and when crossing the breakpoint, reset the compact menu.
// Record focus BEFORE hiding anything so focus never stays on a hidden item.
function syncMenu() {
    const navigationHadFocus = navigation.contains(document.activeElement);
    const toggleHadFocus = document.activeElement === menuToggle;
    menuToggle.hidden = !compactLayout.matches;
    setMenu(false);

    if (compactLayout.matches && navigationHadFocus) {
        menuToggle.focus();
    } else if (!compactLayout.matches && toggleHadFocus) {
        // On a new page with no active marker yet, fall back to the first link.
        const startingLink = navigation.querySelector('[aria-current="page"]')
            ?? navigation.querySelector('a');
        startingLink?.focus();
    }
}

// The toggle reads its current attribute, then requests the opposite state.
menuToggle.addEventListener('click', () => {
    setMenu(menuToggle.getAttribute('aria-expanded') === 'false');
});

// Handle Escape within the navbar, not while someone is working elsewhere.
document.querySelector('.nav-container').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenu(false);
        menuToggle.focus();
    }
});

// Run once now, then only when the media query changes truth value.
compactLayout.addEventListener('change', syncMenu);
syncMenu();


// Dismiss the floating menu on outside taps, keyboard departure and history restore.
const bar = menuToggle.closest('.nav-container');
function dismissOutside(event) {
    if (compactLayout.matches && !bar.contains(event.target)) setMenu(false);
}
document.addEventListener('pointerdown', dismissOutside);
document.addEventListener('focusin', dismissOutside);
navigation.addEventListener('click', event => {
    if (event.target.closest('a') && compactLayout.matches) setMenu(false);
});
window.addEventListener('pageshow', syncMenu);
