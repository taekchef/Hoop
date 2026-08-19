# Publishing this repository

The source tree is already initialized on the `main` branch and all bundled commits have been tested.

## From the Git bundle

The release includes `hoop-v0.1.0-git.bundle`, which preserves the full commit history:

```bash
git clone /path/to/hoop-v0.1.0-git.bundle hoop
cd hoop
```

With GitHub CLI installed and authenticated:

```bash
gh auth login
gh repo create taekchef/hoop --public --source=. --remote=origin --push
```

## From the source ZIP

After extracting `hoop-v0.1.0-source.zip`:

```bash
cd hoop-v0.1.0
git init -b main
git add .
git commit -m "Build Hoop v0.1"
gh repo create taekchef/hoop --public --source=. --remote=origin --push
```

## Using the included publisher

Inside either checkout, the repository also contains:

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

The script refuses to publish uncommitted changes. It either creates the repository or attaches and pushes to an existing one.
