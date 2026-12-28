# Your models

The Models button beside the account, and what it keeps: the models a
person has used, for how long and at what cost, and their favorites.

- Who has one. On the hosted site a signed-in person, from the moment
  they sign in or make the account; a guest has none, their keys being
  forgotten within hours. On a computer the app is its owner's, so the
  button always shows. `keepsModels()` in `public/js/my-models.js`
  decides, and `renderAccount` calls `renderModelsButton` on every load,
  so signing in or out shows or hides it and reads the book afresh.
- What a use is. The page reports one when a model finishes working for
  the person: a chat reply (`send` in `chat.js`, once the model said or
  thought something), or a run of pictures or clips (`runImages` in
  `image-run.js`, once one was made). It sends the model's id, where it
  ran, the seconds from asking to done and the person's own date:
  `POST /api/my-models/use`. A request that never reached a model is
  not a use. On the hosted site nothing runs but the rented GPU, so the
  server counts every use there as rented whatever the page says.
- What is kept (`src/used.js`). For each model, a line per day and per
  place (this computer, a rented GPU): times asked, seconds worked and,
  for rented time, the cost in millionths of a dollar. Also when it was
  first and last used, a star with the time it was given, and a note of
  up to 2,000 characters. Never the words asked or anything a model
  made. Days past a year fold into one "earlier" line; past 500 models
  the oldest that carry no star and no note are let go.
- The cost. Seconds worked times the hourly price the machine was
  rented at (`RUNPOD_POD_COST` in the person's settings, which is the
  price they pay, the site's fee included when renting on credit). The
  server works it out; the page sends no price. It is the cost of the
  time the model was working, not the machine's bill: hours rented and
  idle are not attributed to any model. A use on a machine whose price
  is not on record is kept with its time and shown as "price not on
  record". Sums under a cent show as "under $0.01".
- Where it is kept. On the hosted site in the account's own file,
  encrypted with the same secret as the settings (`accounts.used`,
  `accounts.saveUsed`), so deleting the account deletes it, and an
  earlier unproven account's book does not pass to whoever proves the
  address with Google. On a computer in `models-used.json` in the app's
  folder.
- The window (`#my-models`). Two tabs: History, the models used, latest
  first; Favorites, the starred ones, latest star first, used or not.
  Each model is one line (name, last used, time in all, where, cost)
  that unfolds to the detail: money spent on rented GPUs, times asked
  on a rented GPU and on this computer, the rating, the note, and a
  table of days. The rating is read from the browser's own ratings
  (`ratingsOf` in `ratings.js`), which never go to the site, so another
  browser shows the same history without them. Open the model, Remove
  from history. Under the history, a switch stops uses being written
  (`POST /api/my-models/keeping`) and Clear the history forgets every
  day and cost (`/clear`); favorites and notes stay through both.
- The star. In a model's window (`#fav-model`, beside Hide this model)
  and on each line of the Models window: `POST /api/my-models/favorite`.
- Routes (`src/routes/used.js`): `GET /api/my-models`, and `POST`
  `/use`, `/favorite`, `/note`, `/forget`, `/clear`, `/keeping` under
  it. On the hosted site all of them answer 401 to a visitor or a guest,
  and writes are held to 2,000 an hour for an account.
- Not counted yet: models asked through a comparison, a feature test or
  "improve with another model", and the model tried in the browser demo.
