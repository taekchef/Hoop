# Publishing this repository

The source tree is already initialized as a Git repository on `main` with tested commits.

With GitHub CLI installed and authenticated:

```bash
./scripts/publish-github.sh
```

The script defaults to:

```text
owner: taekchef
repository: hoop
visibility: public
```

Override these without editing the script:

```bash
HOOP_GITHUB_OWNER=another-owner \
HOOP_GITHUB_REPO=another-name \
HOOP_GITHUB_VISIBILITY=private \
./scripts/publish-github.sh
```

The script refuses to publish uncommitted changes and will either create the repository or attach and push to an existing one.
