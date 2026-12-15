# Gateprint design and verification

Gateprint places the token check first. Its original gate-and-print mark, high-weight
system headlines, full-width sky `#60CDFF` and cobalt `#002991` bands, and outlined
secondary buttons distinguish a presentation inspired by PayPal España's editorial
approach without copying its logo or font. Dark `#00183E` type sits on sky, white on
cobalt. The photo is decoration; it does not depict an actual swap or endorsement.

- **Check:** select a token or proposed quote and a policy; no form submission on page open.
- **Decision:** text, an icon and a supporting color distinguish Allow, Warn and Block.
  Evidence rows reveal endpoint and time without crowding the first view.
- **Receipt:** exports and the signed permalink preserve evidence. The optional,
  existing Devnet proof is under a disclosure and stays locked unless it is allowed.
- **States:** idle, pending, validation, unavailable and retry retain the source distinction.
  Reduced motion disables entrance and loading animations. Live labels only apply to live results.
- **QA scope of this design review:** local synthetic HTTP/API/MCP data only. Live behaviour is documented in the README evidence section and the Devnet run logs.
