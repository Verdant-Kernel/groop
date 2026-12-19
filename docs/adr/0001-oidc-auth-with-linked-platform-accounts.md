# OIDC/OAuth2 login with separate linked Platform Accounts

Users sign in via Google (OIDC) or Discord (OAuth2), while external storefronts—starting with Steam via OpenID 2.0, and extensible to Epic Games or others later—are connected separately as **Platform Accounts**. Decoupling authentication from game storefronts keeps identity independent of Valve, supports non-Steam games and manual ownership, and allows auto-linking or explicitly linking multiple login providers to the same **User**.

## Considered Options

- **Sign in with Steam (OpenID 2.0) as the sole login method**: Eliminates a separate "connect Steam" step, but ties every user's account to Steam, provides no email for cross-provider linking, and makes future non-Steam storefronts awkward.

## Consequences

- Steam OpenID 2.0 is still used to verify ownership of a `SteamID64` when connecting a Steam **Platform Account**, avoiding manual URL/ID entry.
- Because Discord uses OAuth2 rather than strict OIDC discovery, the `AuthProvider` port must accommodate both standard OIDC (Google) and OAuth2 user-info flows (Discord), alongside a multi-user offline switcher in `DEV_MODE`.
