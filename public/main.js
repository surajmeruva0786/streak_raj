import { icon } from './icons.js';
import { profiles, selectedProfile } from './profiles.js';

const profile = selectedProfile(location.search);
if (profile) {
  document.title = 'StreakRaj · ' + profile.name;
  import('./app.js');
} else {
  const requestedPage = /^#[a-z]+$/.test(location.hash) ? location.hash : '';
  const root = document.querySelector('#app');
  root.classList.add('profile-home');
  root.innerHTML = '<main class="profile-chooser">'
    + '<div class="profile-chooser-brand"><span class="brand-mark">' + icon('logo', 20) + '</span><span>streakraj.</span></div>'
    + '<h1>Choose your profile</h1><nav class="profile-choices" aria-label="Profiles">'
    + Object.values(profiles).map(({ id, name, monogram, color }) =>
      '<a class="profile-choice" href="?profile=' + id + requestedPage + '">'
      + '<span class="profile-picture ' + color + '" aria-hidden="true"><span>' + monogram + '</span></span>'
      + '<span class="profile-choice-label"><strong>' + name + '</strong>'
      + '<span class="profile-choice-arrow">' + icon('arrow', 16) + '</span></span></a>').join('')
    + '</nav></main>';
}
