## Summary

## Evidence

UI changes: replace the placeholders with externally hosted Before and After viewport stills from `make pr-media` (`https://storage.googleapis.com/vk-repo-media/groop/...`). GitHub `user-attachments` URLs are also valid.
Other changes: test output is enough.

![Before](...)

![After](...)

### Interaction Recording

Optional. For dynamic UI changes, add a ≤ 15s silent clip or animated still.

- [ ] Captures are viewport-only using synthetic `DEV_MODE` fixtures (no personal/real user data)
- [ ] No PR screenshots or recordings are committed to git

## Test plan

- [ ] `make check`
