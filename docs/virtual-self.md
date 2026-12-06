# Virtual Self

Virtual Self is an isolated copy of the tracked PONYX3 source tree inside a normal PONYX3 Build workspace. It is deliberately separate from the running application and from the repository checkout.

## Create and edit

1. Open **Tools** and choose **Virtual Self**.
2. PONYX3 generates a source seed from tracked repository files during `npm run dev` and `npm run build`.
3. The seed is validated and copied into a new project named **PONYX3 Virtual Self**. Opening it again reuses that project.
4. Use Build/AI Repair or Files & Code Editor to inspect and modify the copy.
5. Use **Export Project** to download the current source copy as a ZIP.

The seed includes allowlisted text source, config, documentation, workflow and lock files. It excludes environment files, credential-like paths, key/certificate files, symlinks, binary files, generated/build directories, and oversized inputs. The seed is bounded to 1,000 files, 2 MiB per file, and 24 MiB total. Generation walks the allowlisted source directories and does not require Git metadata, so the exported ZIP can be rebuilt after extraction.

## Restore

**Restore Virtual Self Seed** replaces the current Virtual Self workspace with the source seed that shipped with the running PONYX3 build. It asks for confirmation and cancels an active AI run first. Export the current workspace before restoring if its edits may be needed.

## Promotion and testing boundary

Virtual Self does not write into the running PONYX3 application, the user's repository, GitHub, or a deployment target. Its ZIP is a reviewable source artifact. To test an exported ZIP, extract it and run the repository's validation commands (`npm ci`, `npm run lint`, `npm test`, `npm run build`, and `npm run smoke:dist`) before committing. Desktop/native packaging and deployment remain separate release steps.

This isolation is intentional: a broken source edit must not be able to overwrite the working PONYX3 application automatically.
