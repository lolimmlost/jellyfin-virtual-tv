# Security Policy

## Supported versions

Security fixes go into the latest minor release. Older releases don't get
patches; upgrade to the latest version to pick up a fix.

| Version | Supported |
|---|---|
| Latest minor (currently 1.1.x) | Yes |
| Anything older | No |

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a security
problem.**

Report it privately through GitHub's private vulnerability reporting: open the
[Security tab](https://github.com/lolimmlost/jellyfin-virtual-tv/security) and
choose **Report a vulnerability**. Include what you found, the version or commit,
and the steps to reproduce it.

You'll get an acknowledgement, and we'll keep you updated in the advisory until a
fix ships. Credit is given in the advisory unless you'd rather stay anonymous.

## What counts as a security issue

Report privately anything that could lead to:

- leaked secrets, such as the Jellyfin API key turning up in logs, responses or
  the client bundle
- authentication or access-control bypass
- unintended network access
- exposure of user data

Bugs that don't have a security impact, such as playback glitches or a wrong
guide entry, are welcome as ordinary
[issues](https://github.com/lolimmlost/jellyfin-virtual-tv/issues/new/choose).

## How fixes are handled

Serious flaws never become public issues. Fixes are developed in the advisory's
private fork, reviewed there, and published together with the advisory once a
release is out.
