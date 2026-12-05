# Your own sample pages

Put comic pictures here to measure how the translator does on them. **Nothing in this folder
is committed** except this file: comic pages usually belong to someone, so add only pages you
are allowed to use, and keep them on your computer.

```text
samples/japanese/    pages read as Japanese
samples/korean/      pages read as Korean
samples/chinese/     pages read as Chinese
```

Then, from the project folder:

```powershell
.\.venv\Scripts\python.exe -m backend.devtools.eval_samples
```

No pages of your own? The openly licensed ones used by the test page work too:

```powershell
.\.venv\Scripts\python.exe -m backend.devtools.eval_samples --root tests/manual/comics
```

To only try the translator on a picture, you do not need this folder: open the
[test page](../tests/manual/README.md) and use **Try your own pages**.
