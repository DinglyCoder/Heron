const hawkeye = "https://devfolio.co/projects/hawkeye-6756";
const repository = "https://github.com/DinglyCoder/Heron";

export const homeIntro = `<section class="home-intro" aria-labelledby="home-title">
  <div class="hero-copy">
    <h1 id="home-title">Human-approved posts on X</h1>
    <p>Sign the exact text you publish and give readers a proof they can check.</p>
    <a class="cta" href="/sample-proof">View a sample proof <span aria-hidden="true">↗</span></a>
    <a class="hero-link" href="/install">Install &amp; use</a>
  </div>
  <svg class="hero-waves" viewBox="0 0 320 240" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <pattern id="ripple" width="160" height="12" patternUnits="userSpaceOnUse">
        <path d="M0 6C24 6 24 1 48 1S76 10 104 10S136 6 160 6"/>
      </pattern>
    </defs>
    <rect class="ripples" width="384" height="240" fill="url(#ripple)"/>
  </svg>
</section>`;

const sampleProof = `<h1>Heron sample proof</h1>
<p class="page-lead">Explore what readers see when they open a Heron proof. This example uses a fictional post and credential.</p>

<section class="info-section">
  <h2>Example post</h2>
  <blockquote class="sample-post">Thanks to everyone who joined our community meetup. What should we talk about next time?</blockquote>
  <p class="verdict ok">Example result: the published text matches the receipt.</p>
</section>

<section class="info-section">
  <h2>What the receipt records</h2>
  <dl class="meta">
    <dt>X post ID</dt><dd><code>1800000000000000000</code></dd>
    <dt>Receipt ID</dt><dd><code>c2FtcGxlLXByb29mLWlkIQ</code></dd>
    <dt>Credential</dt><dd>Example personhood credential</dd>
  </dl>
  <p>On a live proof, Heron checks the receipt signature and whether the credential is active. Readers can compare the published text and post ID with the receipt; the public post needs no Heron marker.</p>
</section>
<a class="cta" href="/install">Install &amp; use Heron <span aria-hidden="true">↗</span></a>`;

const about = `<h1>About Heron</h1>
<p class="page-lead">Heron gives readers a way to recognize posts a verified person chose to stand behind.</p>

<section class="info-section">
  <h2>From Hawkeye to Heron</h2>
  <p>Hawkeye began at ETHDenver as a Texas Blockchain hackathon project. It used Humanity Protocol and Chainlink to check personhood and published to X through a separate website.</p>
  <p>Heron rebuilds that idea as a Chrome extension and companion site. You approve the final draft with a passkey, publish ordinary text, and Heron signs a receipt that readers can open from the badge.</p>
  <a href="${hawkeye}">View the original Hawkeye project</a>
</section>

<section class="info-section">
  <h2>Why it matters</h2>
  <div class="feature-grid">
    <div><h3>Human verification</h3><p>A valid badge marks a specific post approved by someone with an active personhood credential.</p></div>
    <div><h3>Connection</h3><p>Knowing a person stood behind a post can make it easier to reach out and find people with shared interests.</p></div>
    <div><h3>Conversation</h3><p>A proof gives readers another signal when deciding where to spend their attention or start a discussion.</p></div>
  </div>
</section>

<section class="info-section">
  <h2>Why use Heron</h2>
  <div class="feature-grid">
    <div><h3>Decentralized verification</h3><p>Live personhood attestations are publicly checkable on Base Sepolia. Heron signs each post receipt separately.</p></div>
    <div><h3>Safer sharing</h3><p>You review the post before approving it with a passkey. When readers check proofs, the extension compares the displayed text locally.</p></div>
    <div><h3>Community building</h3><p>Groups can use verifiable posts for introductions, updates, and discussions where personal accountability matters.</p></div>
  </div>
</section>
<p class="info-note">A badge shows approval of the published text. Readers still need to judge its accuracy and decide whom to trust.</p>
<a class="cta" href="/install">Install &amp; use Heron <span aria-hidden="true">↗</span></a>`;

const install = `<h1>Install &amp; use Heron</h1>
<p class="page-lead">Run the local demo in Chrome, then try the same proof flow on a plain-text X post.</p>

<section class="info-section">
  <h2>Install the Chrome extension</h2>
  <p>You’ll need Chrome 137 or newer and Node.js 22.13 or newer.</p>
  <ol class="guide-steps">
    <li>Get the <a href="${repository}">Heron repository</a>. In a terminal, run these commands and leave the server running:
      <pre>git clone ${repository}.git
cd Heron
npm ci
npm run dev</pre></li>
    <li>Open <code>chrome://extensions</code> in Chrome and turn on <strong>Developer mode</strong>.</li>
    <li>Click <strong>Load unpacked</strong> and select <code>Heron/extension</code>. If Heron is already installed, reload it on the Extensions page.</li>
    <li>Open <a href="http://localhost:3211/">Heron at localhost:3211</a>. Use the same address throughout the local demo so Chrome can find your passkey.</li>
  </ol>
</section>

<section class="info-section">
  <h2>Publish a marker-free sample</h2>
  <ol class="guide-steps">
    <li>Select <strong>Create passkey</strong>, then <strong>Enable test credential</strong>. Use <strong>Sign in</strong> if you already created a passkey.</li>
    <li>Write a question in <strong>Post with Heron</strong> and publish it. Your passkey approves the exact draft before the local adapter posts it.</li>
    <li>Open the receipt from the <strong>Heron verified</strong> outcome. No <code>heron:…</code> marker is added to the post.</li>
    <li>Open Heron from the Chrome toolbar and choose <strong>Check post proofs</strong>. Click the <strong>Heron demo proof</strong> badge beside the timestamp to inspect the receipt.</li>
    <li>Open the badge placement demo, tag the seeded parody, sports, and finance accounts, and use <strong>My tags</strong> to rename, recolor, or remove labels.</li>
  </ol>
</section>

<section class="info-section">
  <h2>Use Heron on X</h2>
  <p>The prototype shares one publishing-adapter contract between the working local composer and the X browser observer. The adapter approves the final plain-text draft, observes the published post ID and text, and confirms the receipt without adding a marker. To see proof and personal-tag badges while reading X, open Heron on the tab and choose <strong>Check post proofs</strong>.</p>
  <p class="info-note">Legacy <code>heron:…</code> receipts still open and can be certified from <strong>Certify legacy marked post</strong>.</p>
  <p class="info-note">Local test credentials produce demo badges, including on X. Live personhood verification requires a Heron service configured with World ID and Base Sepolia. <a href="${repository}#connect-world-id-and-base-sepolia">See the operator setup</a>.</p>
</section>`;

export const informationPages = {
  "/about": { title: "About", content: about },
  "/install": { title: "Install &amp; use", content: install },
  "/sample-proof": { title: "Sample proof", content: sampleProof },
};
