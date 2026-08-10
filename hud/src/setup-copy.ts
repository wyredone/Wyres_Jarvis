export function setupStepIntros(platform: string): Record<string, string> {
  const windows = platform.toLowerCase().startsWith("win");
  return {
    preflight: windows
      ? "First, a brief inspection of the premises: Windows, Node, and PowerShell. Hermes brings its own PortableGit."
      : "First, a brief inspection of the premises: the operating system, Node, a working git, and curl.",
    hermes: "Next I install Hermes, the engine your staff runs on. It takes a moment, and you will see every line of it.",
    profile: "Now I install the JARVIS profile and lay out the workspace, briefs, skills, and cron folders.",
    "compose-roles": "Time to bring in the staff. Sarah, Tom, Bobby, Scout, and Ava join the household and their personas are merged into your operations manual.",
    model: "Choose the provider that should do our thinking. The key is written to your profile .env on this machine and nowhere else.",
    slack: "Slack gives you the phone brief and remote approvals. Optional, sir, though I do recommend it.",
    "api-server": "I will enable the local API server so this HUD can pair with your gateway.",
    voice: windows
      ? "Voice is not available on Windows yet, so I will leave it cleanly skipped while the rest of the household comes online."
      : "Voice is optional. If you opt in, I install local push-to-talk for the Hermes terminal — run /voice on, tap Ctrl+B, speak, and pause; I answer aloud. This HUD itself stays typed chat.",
    service: "I will install the gateway service so the household keeps running after you close this window.",
    "install-app": windows
      ? "Now I build the JARVIS HUD installer, so you can open me from the taskbar or Start menu rather than a terminal."
      : "Now I build JARVIS HUD as a proper application on this machine and install it, so you open me from the Dock or applications menu rather than a terminal.",
    hello: "A short hello, to confirm the office is open.",
    summary: "And finally the ledger: what was done, and what remains for you.",
  };
}
