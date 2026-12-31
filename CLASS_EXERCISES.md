# In-class exercises

YanLearn Recorder has a **Class exercises** panel. It works for courses with
recordings on or off, and does not depend on the tutor being in a voice channel.

## In a website meeting

Exercises work for every subject. **Written answer** collects text, and **Python** adds the code
editor, question bank and run checks. A class starts with the type it used last; before that,
coding courses start on Python and other courses on Written answer (`isCodingCourse`). Both share
the timer, inline comments, retries and history. Written answers have no file or drawing upload.

The Python question bank is private to one account; see "Question bank" below.

1. Open **Class exercises**, click **Start exercise**, type or paste a question, and click **Share in meeting**. Review the editable question and starter files before sharing. Only the chosen question goes to students. Students are notified in the call; this does not send a Discord announcement.
2. Set the time limit (15 minutes by default). Starter code and submissions with Python errors are under **Exercise options**. While the exercise is open, the timer can add or remove time, be set to a new time, or stop. **Resume timer** continues with the time that was left.
3. Students run code, inspect output, and submit in the meeting. **Interactive** is selected by default. When the program calls `input()`, type the answer and press Enter or **Send**. Enter alone submits a blank line. **Send EOF** signals the end of the input stream. Choose **Test input** to paste all lines before running. By default the submit button requires a successful browser run of the current draft. The API independently parses syntax without executing student code; runtime checks happen in the browser.
4. The longest-waiting submission opens first, and grading it moves to the next. Select code or click a line number to comment. **Run this code** runs a private copy in the isolated browser runner. Mark it perfect or return it for revision. Anchors stay on the exact submitted attempt. Reopen the current exercise if needed.
5. Outside the lesson, **[/python-practice](https://learn.ethanyanxu.com/python-practice)** opens a tab-local practice workspace. Use **+ File** to add a module or a text file, and download individual files to keep them. A text file the program saves appears as a tab, during the run whenever it waits for `input()` and again when it ends, and the next run starts with it (`mergeSaved`). Such files are part of the submitted answer. Additional files follow a reserved line marker such as `# %% file: notes.txt` in the submitted source. Comments preserve offsets within this snapshot. Code runs in the browser and is never submitted. The runner supports console input/output and text files in the program's own folder, not access to YanLearn data.

### Tests, async code and what a browser cannot do

**Run tests** appears beside **Run Python** when `main.py`, or a file named `test_*.py` or `*_test.py`, defines tests
(`testTargets` in `src/lib/pythonTests.ts`). It runs the real pytest with `-v` and shows its report. All tests passing counts as a
successful run for submission. pytest and the three packages it needs are unmodified PyPI wheels in `public/python`, pinned by hash
in `src/lib/pythonRunner.ts` and downloaded only by programs that use pytest. To update one, replace the wheel, its name and its hash together.

`src/lib/pythonPrelude.ts` runs before each program. It makes `asyncio` use Python's own blocking event loop, so async code works
in browsers with and without Promise Integration, and `time.sleep()` blocks other tasks as it does on a computer. It also makes the program
the real `__main__` module, which `@patch("__main__.name")` and `unittest.main()` need.

Python in a browser cannot start threads (`threading`, `ThreadPoolExecutor`, `asyncio.to_thread`) or processes (`multiprocessing`,
`ProcessPoolExecutor`, `subprocess`), reach the internet, or install packages. The editor shows Python's own error and says why
(`PythonNotice`). It never imitates threads: the order of the output would mislead. Teach those lessons with Python on a computer.
These standard modules are missing too: `sqlite3`, `ssl`, `lzma`, `tkinter`, `turtle`, `curses`, `readline`.

The execution time limit pauses while students type. The class deadline continues to run. Browsers with WebAssembly JavaScript Promise Integration resume the same program after `input()`. Older browsers replay prior answers in an isolated worker, so time-dependent code may produce different results. Input lines stay in the browser.

## Question bank

The bank opens only for Ethan's own account (`src/lib/questionBankAccess.ts`). The server refuses
everyone else, other management and tutors included, and they see no picker: they type or paste
their questions. Viewing Ethan's account as another member of management does not open it.

The questions live only in the table `python_question_bank`, because this repository is public.
Never commit their text, in tests and migrations included. Without the table or its rows the picker
is simply hidden. The database backups cover them.

To change them, edit the private JSON file (an array of `title`, `prompt` and an optional
`starter`, in the order shown), then replace the whole bank:

```powershell
node scripts/question-bank-sql.mjs <questions.json> > 20270101120000_question_bank_rows.sql
```

Copy that SQL to `C:\ProgramData\YanLearn\migrations` on the server and run `apply-migration.ps1`
on it, as in `SELF_HOSTING.md`. Use a new file name each time. It runs in one transaction and undoes
itself unless every stored row matches the file. No website update is needed.

## Test classroom

Open **[/meet/test](https://learn.ethanyanxu.com/meet/test)** → **Class exercises** to rehearse the paste, run, submit, comment, return and resubmit flow independently of the database. The practice room switches between the tutor and student views as you publish, submit, and return work. Use the two view buttons to switch manually. In either room, **Expand editor** uses the full meeting width while keeping call controls available. **Show class** restores the video alongside the exercise. Practice attempts stay in the current tab. Sign into YanLearn on a second device with the same account and join as a companion to try annotating the primary device's share. The test room never sends Discord messages or touches live exercise submissions.

## Using Recorder

1. Sign in to Recorder, choose **Class exercises**, and select the class.
   The list includes classes from the past and next 30 days. Tutors see their
   own and co-taught courses; management can manage any course.
2. Type a question and choose a time limit (3 minutes by default), then select
   **Share question & start timer**. The timer starts immediately.
3. YanBot posts the class link once in that course's Discord channel, mentioning
   only the course role. **Copy class link** is also available. No messages are
   sent to the everyone channel, and subsequent questions do not announce again.
4. Students open that link and sign in to their enrolled YanLearn account. The
   page automatically shows each new question and its countdown. Students can
   see only their own submissions and feedback, never classmates' answers.
5. Recorder shows each responding student's name, answer, and attempt history.
   Choose **Mark correct & send feedback** or **Mark incorrect & send feedback**.
   An incorrect answer can be revised and resubmitted while the timer is open.
   A correct answer is complete; a pending answer must be marked before retrying.
6. Expiry or **Stop timer & freeze submissions** closes submissions, including
   resubmissions. Tutors can still mark and give feedback. Sharing a new question
   also freezes the previous one. Review older questions using the review menu.

Question, answer, and feedback text preserve newlines, tabs and spaces. Student
answers use a monospace editor; Tab inserts four spaces, while Shift+Tab leaves
the field. A page refresh loses an unsent draft, but ordinary question polling
does not overwrite it. Submitted answers and feedback are stored in the database.

The student URL is `/class-exercises/<course_classes.id>` for the entire class.
The login flow returns students to that URL. The timer continues during
disconnections and server checks reject late or stale-question submissions.
Questions cannot be reopened; publish a new question for another timed attempt.

In Recorder's **Try the recorder** mode, the same panel operates entirely in
memory. **Add practice student answer** provides a sample to mark, including a
second attempt after an incorrect mark. It sends no API requests or Discord
messages and creates no public link.

## Deployment

1. On the self-hosted YanLearn database, apply `20260915010000_class_exercises.sql` if absent, then `20261220201800_python_exercises.sql`, then `20261221190000_exercise_timer.sql` with `ops/apply-migration.ps1`. Do not use the retired hosted Supabase database.
2. Verify the migration, then smoke-test as a tutor and an enrolled student in the same meeting. If the site deploys before the migration, the test classroom and legacy Recorder flow remain available while real-class Python publishing is disabled.
3. No new Recorder release is required for the website features.

The existing Discord bot/guild settings are sufficient; there are no new secrets.
If an announcement fails, the question is still saved and live. Recorder shows
the error and provides **Retry Discord announcement**, or the tutor can copy the
link. Successful announcements are stored per class; a DB claim prevents parallel
sends, and a stable Discord nonce deduplicates immediate uncertain retries.
The [Discord message API](https://docs.discord.com/developers/resources/message#create-message)
only deduplicates nonces for a few minutes, so a process failure after
sending but before saving the success marker can still cause a duplicate on a
much later retry. It will contain the same class link.

## Access and timing guarantees

- Every new table has RLS with deny-all direct-access policies. Only authenticated
  server routes use the service role. The mutation RPC is not executable by
  `anon` or `authenticated` clients.
- Recorder bearer routes authorize the class owner, co-tutor, or management.
  Student cookie routes require enrollment (tutors can preview), and filter
  submissions by the authenticated student's ID in the database. Students also get
  `perfectCount`, how many people have the current question marked perfect: a
  number only, with no names or IDs. POST never
  accepts a caller-supplied student identity as authority.
- All mutations lock the class room first, then check `clock_timestamp()` inside
  the transaction. Stop, publish, submission, and grading share that lock order.
  An older transaction cannot use its start time to sneak past the deadline.
- Client-generated UUIDs make publish/submit retries idempotent. Attempt history
  is retained, stale attempts cannot overwrite a resubmission's grade, and the
  database independently verifies enrollment for submissions.
- Limits: 100 questions per class; 10–7,200 seconds per question; 16,000 characters
  per prompt, 30,000 per answer, 10,000 per feedback message. Student code is never executed on the server or
  interpreted as HTML.

## Verification

`npm test` includes actual PostgreSQL migration/RPC tests via PGlite, endpoint
authorization and privacy tests, and DOM tests of the actual Recorder module and
student React component. Run `npm run build` and the normal lint checks too.
PGlite is an embedded single-connection PostgreSQL runtime; the queued-request
tests are not a substitute for a production multi-connection load test.
Native Recorder and real Discord delivery need a deployed environment for a
final smoke test; browser fixtures and unit tests never send real messages.
