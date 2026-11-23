# Spikes

Time-boxed probes that settle a question before an ADR. One folder per spike, named after its
issue (e.g. `01-instance-mode/`).

- Keep them light: no tests required, and no build setup beyond what the question needs.
- Copy anything you need from `reference/` into the spike folder. Never edit `reference/`.
- Each spike folder has a short `README.md`:
  - **Question**: what it tried to find out (link the issue)
  - **What I did**: how to run it
  - **What it showed**: numbers (FPS, ΔE) with the device and resolution, and anything approximate
  - **So**: what it means for the ADR

Spikes aren't library code. Once an ADR is accepted, the library is built fresh in its own
folders, and the spike stays here as the record.
