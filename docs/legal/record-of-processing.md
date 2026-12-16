<!-- Draft for owner review; not legal advice. -->

# Record of processing (internal)

Last updated 17 December 2026. Controller: Pranav Ramanathan, operating PaperWeave as an individual, UK. Contact: privacy@paperweave.tech.

| Activity                 | Data subjects              | Data                                                   | Purpose                    | Lawful basis                                     | Recipients                                              | Transfers                                                          | Retention                                  |
| ------------------------ | -------------------------- | ------------------------------------------------------ | -------------------------- | ------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------ |
| Accounts and sign-in     | Users                      | Email, display name, session cookie                    | Provide the service        | Contract                                         | Oracle Cloud (host, UK London); Resend (sign-in emails) | Resend: US (UK-US data bridge if certified, else IDTA/UK Addendum) | Life of account                            |
| Papers and collaboration | Users, collaborators       | Papers, files, comments, review items, version history | Provide the service        | Contract                                         | Oracle Cloud                                            | None                                                               | Life of account or paper                   |
| Waitlist and invitations | Prospective users          | Email                                                  | Admit people to the beta   | Legitimate interests                             | Oracle Cloud; Resend                                    | Resend: US                                                         | Until invited or asked to remove           |
| Security and rate limits | Users, visitors            | IP address, request logs                               | Security, abuse prevention | Legitimate interests                             | Oracle Cloud                                            | None                                                               | Length of limit window; logs 50 MB rolling |
| Backups                  | Users                      | Database contents (all of the above)                   | Recovery                   | Legitimate interests                             | Backblaze B2 (encrypted before upload)                  | Backblaze data centre (region to confirm)                          | 30 days                                    |
| AI writing assistance    | Users on papers with it on | The passage asked about                                | Writing help               | Consent (per paper, by owner)                    | Anthropic                                               | US (UK-US data bridge if certified, else IDTA/UK Addendum)         | Per provider terms                         |
| User's own AI account    | Users who connect one      | The passage asked about                                | Writing help               | Contract; user's own agreement with the provider | OpenRouter or Anthropic (user's account)                | US                                                                 | Per user's provider agreement              |
| Citation lookup          | Users                      | DOI only                                               | Fetch citation metadata    | Contract                                         | Crossref                                                | US                                                                 | Not retained by us beyond the paper        |

Not shared: spelling and grammar checks (LanguageTool is self-hosted).

Security measures: TLS; content security policy; sign-in by hashed one-time links; builds in a sandbox; backups encrypted before leaving the server; rate limits.

Rights requests: privacy@paperweave.tech, answered within one month. Erasure: self-serve at /account or by email. Portability: per-paper ZIP download.

Open items: confirm Backblaze bucket region; confirm each US provider's data bridge certification; check that rate-limit rows (stored in the database by Better Auth) are cleared after their window.
