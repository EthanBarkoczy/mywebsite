const menuToggle = document.querySelector('.menu-toggle');
const navigation = document.getElementById('primary-nav');
const compactLayout = window.matchMedia('(max-width: 640px)');

function setMenu(open) {
    menuToggle.setAttribute('aria-expanded', String(open));
    navigation.hidden = compactLayout.matches && !open;
}

function syncMenu() {
    const navigationHadFocus = navigation.contains(document.activeElement);
    const toggleHadFocus = document.activeElement === menuToggle;
    menuToggle.hidden = !compactLayout.matches;
    setMenu(false);

    if (compactLayout.matches && navigationHadFocus) {
        menuToggle.focus();
    } else if (!compactLayout.matches && toggleHadFocus) {
        navigation.querySelector('[aria-current="page"]').focus();
    }
}

menuToggle.addEventListener('click', () => {
    setMenu(menuToggle.getAttribute('aria-expanded') === 'false');
});

document.querySelector('.nav-container').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
        setMenu(false);
        menuToggle.focus();
    }
});

compactLayout.addEventListener('change', syncMenu);
syncMenu();

