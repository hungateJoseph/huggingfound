# The page and accounts

How the front page, a model's window and the account window are put together, and who sees adult models.

- The front page. A dark hero band (`#home.hero`)
  holds the headline in Bricolage Grotesque (the latin variable file is in
  `public/fonts`, OFL, served with a year's cache; nothing is fetched from
  Google), one sentence, the search, five example chips, and on the right
  the demo (`#demo`, `startDemo()` in public/js/search.js): one search typed out,
  three results, a download bar, a line of notes and a Claude check, on a
  13-second loop that pauses in a hidden tab; with reduced motion asked
  for it sits on its finished state. Under the band one line of category
  links (`#browse-invite`, inside the hero section). Then, in `main`: the
  nothing: the band fills the screen (`min-height:
  calc(100vh - 56px)`, the page's footer hidden on the front page) and
  ends in one line at its foot (`.hero-foot`): the cost in a sentence
  (free models, a GPU from $0.20 an hour) and the links About the
  developer and, on the site, Privacy. The picks rail, the cost figures,
  the two drawings and the reasons grid are gone; the front page is dark
  to the bottom (`body` outside results and browse) and fits a laptop
  screen without scrolling, which the scan checks. The band's category line shows only in
  results and Browse; the front page has one "Browse all models" button
  (`#browse-all`, which clicks `#nav-browse`). In results and browse
  modes the band shrinks to the search and the category line and `#why`
  is hidden by `body[data-mode]`.
  Palette: paper, a deep blue-black (`--dark`, the bar and the band run
  into each other, with a faint coral glow top right), and one coral
  (`--accent`) for primary buttons, links, live marks and sparks. The bar
  holds only the name (a link home) and Sign in or the account; Settings
  and Check an answer sit at the end of the category line, on every view;
  Check an answer only once a model has made something in that browser
  (`hf:made` in localStorage, set by a finished reply, a picture or a clip). The things the "vibe coded" write-ups name were taken out on
  purpose: the Tailwind slate-and-blue defaults, emoji as icons, feature
  cards in a grid, cards around every section, all-caps section titles,
  the headline-then-softer-subheadline hero, and the paragraph under
  every heading. The scan's first step checks the hero, the font, the
  demo's finished state, the tiles, the figures and that it all steps
  aside for results.
- The model window in screens. `renderModel` lays the runnable
  window out as panes with a tab row (`.panes-nav`): Fit (`.fit-card`:
  the size large, one sentence from `fitSentence()` on whether it fits
  this Mac, a 16 GB laptop or the rented GPU, what it makes, and the
  speed as one word from `estimate().word`, Fast, Quick, Slow or Very
  slow, with the sentence as its tooltip; the Where buttons; a Set it up
  or Use it button), Set up (`#steps`), Use (`#try`) and What people say
  (`#voices`). One pane shows at a time (`#modal-body.staged`); the
  screen a model was left on is kept for the session (`state.pane`), a
  running step keeps Set up, and a ready model opens on Use. "All at
  once" (`hf:panes` = all in localStorage, which nothing on the page sets any
  more) lays them out in a column; the scan sets that for its pages and
  tests the staged window in a step of its own. Cards show the same one word
  (`speedWord` from the server) with the sentence as the title. On the
  site, Set up is two ways: "Let HuggingFound download it", which picks
  the rented GPU, and "Download it yourself", a fold with every step's
  title and command (no step text, all steps shown, since nothing is
  marked done there) and the app's install commands folded under it. In
  What people say the users' lines sit under one "User reviews" label;
  the author's line is gone (the card text stays under Sources); the
  "In HuggingFound" and "Not here yet" settings advice is shown in the
  try box instead (`renderAdvice`, `state.advice`), under the chat's
  instructions, once the model is set up. Elsewhere shows only the
  sources that had something; with nothing found the fold is hidden.
- Accounts and adult models. `accounts.register`/`login`: an
  email and a scrypt-hashed password, `verified: false`; Google sign-in
  sets `verified: true` and, finding an unverified password account on
  the same address, drops its password (whoever proves the address owns
  it) and sets aside the keys that account saved, which come back only
  for its password (`POST /api/account/set-aside`). Routes
  `/api/auth/register` and `/api/auth/login`; wrong tries are counted
  for a quarter hour per address and account (10), per account (30) and
  per address (60). `auth.ready` is true on the
  site whether or not Google is set up; the Google line in the sign-in
  windows shows only with a client id. Adult models: `adultAccess(ctx)`
  is true on the site only for `isAdmin` (signed in, verified, address in
  `adminEmails`, set by `ADMIN_EMAILS`) and on a local copy only
  with `HUGGINGFOUND_ADULT=1` (the scan's local server passes
  `adult: true`); `visible(m, ctx)` replaces the old visitor filter,
  `/api/state` carries `access.adult` and `user.admin`, the nsfw
  categories are left out of the state otherwise, the LoRA finder's
  adult switch and parameter are the owner's only, and `/api/model`
  answers 403 "This model is not available here." for an adult model.
  The page: the bar shows the first name as a button (`#account`) that
  opens the account window (`#account-view`: email, name, the keys on
  file masked, the machine, Settings, Sign out, Delete); Settings is one
  window in two columns (keys left, the rented GPU and the local-only
  servers right, the rest folded) with no account box. The account
  window closes on Escape or a click beside it, folds the keys under a
  "Keys on file" bar, shows a Role line to the owner only, and has a
  fold to change the name, or the email on a password account with the
  password given again (`accounts.update`, `POST /api/account/update`:
  the new address must be free, and starts unverified; a Google
  account's address cannot be changed). The dark page and hidden footer
  are scoped to `body.app`, so about.html and privacy.html stay light.
- The window's tabs are Fit, Try model and Use; What
  people say is a small link beside the name (`#say-link`) that opens
  its pane; the all-at-once switch is gone (the preference still works
  when set, which the scan does). On the site, Try model shows two cards
  of equal weight: Download to your device (the app does every step; the
  button `#way-device` unfolds the three install lines) and Run on a
  rented GPU (`#way-rented`, recommended for larger models); the manual
  Ollama steps are gone. Models users report as refusing are always left
  out of a search (`hideRefusing` is fixed on; no toggle). The category
  line shows in Browse only; Browse all models and Check an answer are
  links in the footer.
