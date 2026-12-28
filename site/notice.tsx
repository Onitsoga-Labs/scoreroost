import type { ReactNode } from "react";
import { LIST, MESSAGE } from "../worker/website";
import { COMPANY, FACTS, type Fact, missing } from "./company";
import { COUNTED } from "./layout";
import type { Show } from "./market/frame";

/*
 * /privacy: the notice of our own website, for its visits, its three forms and the mailing list. A copy has its own, from whoever runs it.
 * It says what site/visit.ts, site/ask.ts and site/list.ts do, so change it with them. The legal grounds are a draft until a lawyer read them.
 */

/** A fact of the company. While it is missing, the page says so. That page never goes online: site/company.ts. */
export const Known = ({ fact, children }: { fact: Fact; children?: ReactNode }) => (COMPANY[fact].trim() ? <>{children ?? COMPANY[fact]}</> : <mark>[Missing: {FACTS[fact]}]</mark>);
/** Where the contact leads. scripts/site.tsx lets the page link there. */
export const CONTACT = COMPANY.contact.includes("@") ? `mailto:${COMPANY.contact}` : COMPANY.contact;
const Contact = () => (
  <Known fact="contact">
    <a href={CONTACT}>{COMPANY.contact}</a>
  </Known>
);

const Part = ({ title, id, children }: { title: string; id: string; children: ReactNode }) => (
  <section className="part wrap" id={id}>
    <div className="split">
      <div>
        <h2>{title}</h2>
      </div>
      <div className="says">{children}</div>
    </div>
  </section>
);
const Lines = ({ of }: { of: [string, ReactNode][] }) => (
  <dl className="lines">
    {of.map(([what, says]) => (
      <div key={what}>
        <dt>{what}</dt>
        <dd>{says}</dd>
      </div>
    ))}
  </dl>
);

export const notice: Show = {
  path: "/privacy",
  nav: "Privacy notice",
  title: "Privacy notice for this website | ScoreRoost",
  description: "How the ScoreRoost website counts visits, checks forms for bots and handles messages and sign-ups, who receives your data, and your rights.",
  sky: "deep",
  files: ["privacy.css"],
  made: false,
  body: (
    <>
      <section className="open field">
        <div className="wrap">
          <div className="words">
            <h1>How this website uses your data</h1>
            <p className="lead">
              This privacy notice covers the ScoreRoost website: its pages, the docs, three forms and our mailing list. Every copy of ScoreRoost is run by someone else, and we get no data from it unless its owner fills in the form for our mailing list. If you play a game that uses one, ask the makers of that game.
            </p>
          </div>
        </div>
      </section>

      {missing().length > 0 && (
        <section className="wrap absent">
          <p>
            <b>This notice isn't complete.</b> Facts about the company are missing, and they're marked below. The website can't be deployed like this.
          </p>
        </section>
      )}

      <Part title="Who runs this website" id="who">
        <Lines
          of={[
            ["Company", <Known fact="name" />],
            ["Address", <><Known fact="address" />, <Known fact="country" /></>],
            ["Contact for privacy", <Contact />],
          ]}
        />
      </Part>

      <Part title="When you visit a page" id="visits">
        <p>{COUNTED}</p>
        <p>
          Pirsch is made by Emvi Software GmbH in Germany. Your browser loads its script from there, and the script sends the data straight to Pirsch. Of the page, it gets the title and the address without what follows a question mark, except the names of a campaign in the link. Of the site you came from, it gets only the name and not the page. The script isn't on the pages of our mailing list, and we don't let it send your screen size, the links you follow or what you type in a form. Our own server sends Pirsch nothing and stores nothing about your visit.
        </p>
        <p>
          The script stores nothing in your browser and sets no cookie. It looks there for one setting, called <code>disable_pirsch</code>. If you've set it, the script sends nothing.
        </p>
        <p>
          Pirsch says that it makes a number from your IP address, the text your browser sends about its type, and a value that changes every day. With that number it can tell that several page views came from the same visitor, for up to 24 hours. It also finds your country and city from the IP address, and your browser, system and kind of device from the text.
        </p>
        <p>
          Pirsch says that it doesn't store your IP address. It says that it keeps the text about your browser for up to 30 days, apart from the page views, and that its servers are at Hetzner in Germany. You can read that in <a href="https://docs.pirsch.io/privacy">Pirsch's page about visitors' data</a> and in <a href="https://pirsch.io/privacy">its privacy policy</a>.
        </p>
        <p>We're in the <Known fact="country" /> and read the statistics there. They hold no name, email address or IP address, so we normally can't tell which visits were yours.</p>
      </Part>

      <Part title="When you send a form" id="forms">
        <p>
          There are three forms: one <a href="/docs/license#buy">about a license</a>, one <a href="/showcase#yours">for the showcase</a> and one <a href={MESSAGE.page}>to contact us</a>. All of them ask for your email address and a short text. The first also asks for your studio or company, the second for your game and a link to it, and the third for what your message is about.
        </p>
        <p>What you type is sent to our inbox as an email once <a href="#bots">the check for bots</a> is done, and we use it to write back to you. The website keeps only the number of messages from each form that day, because we limit how many go out. Nothing goes on the showcase page without your yes.</p>
        <p>You don't have to send a form, but we can't answer without an email address.</p>
      </Part>

      <Part title="The check for bots" id="bots">
        <p>
          Our three forms{LIST.open && " and the sign-up for our emails"} use Cloudflare Turnstile to tell people from bots, to keep programs from flooding them. No other page of this website uses it. Nothing of it loads until you start to fill in a form, so if you only read the page, Cloudflare's check doesn't run.
        </p>
        <p>
          Once you start, your browser loads a script from Cloudflare. Cloudflare then gets your IP address and signals of your browser and device, such as the type of your browser and details of its secure connection, and the name of our website and the form. It gives your browser a code. You send us that code with the form, and our server asks Cloudflare whether it's good. We don't add your IP address or anything you typed to that question, and we don't keep the code.
        </p>
        <p>
          Cloudflare does this check for us as our processor. It says that it also uses the same signals to make its check better, and that it's responsible for that part itself. Cloudflare may store or read something in your browser for this check. You can read that in the <a href="https://www.cloudflare.com/turnstile-privacy-policy/">Turnstile Privacy Addendum</a> and in <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>. Its <a href="https://www.cloudflare.com/cookie-policy/">cookie policy</a> says more.
        </p>
        <p>If the check can't tell that you're a person, the form isn't sent. You can try again, or write to our postal address.</p>
      </Part>

      <Part title="When you sign up for our emails" id="list">
        {!LIST.open && <p>The mailing list is closed right now, so nobody can sign up.</p>}
        <p>
          If you sign up for our emails, we store your address, what you typed about your studio or game, what you ticked in the form, what you said yes to and when, and whether you used our website or a copy. We also keep when you signed up, when we last sent you an email after the form, a hash of each link we send you, and your address without its tag (and for Gmail without dots), so that one inbox gets one email a day. We only write to you about what you ticked, and you can take back each yes at any time. The ticks in the form are not a yes yet: you choose again on the page that our email links to, and you're on the list only after you confirm there.
        </p>
        <p>
          We delete your entry 3 days after you ask if you never confirm, 24 months after you last confirmed, saved or chose to stay, and 30 days after you stop everything. If you delete it yourself, it's deleted right away.
        </p>
        <p>We don't track whether you open an email or follow a link. If you sign up from a copy, your browser also shows us its address and your IP address, and we store neither. The check for bots then runs in a small page of our website inside that copy, after you press the button.</p>
        <p>
          Every email from the list has a link to your page, or you can reply. We're in the <Known fact="country" /> and read the list there. The list itself is stored in the EU.
        </p>
      </Part>

      <Part title="Who else handles your data" id="receivers">
        <Lines
          of={[
            ["Cloudflare", "It hosts this website, and delivers the email from a form and the emails that answer a sign-up. So it handles your IP address and every request. It also does the check for bots in the forms. For making that check better, Cloudflare is responsible itself. The number of messages and the mailing list are stored in the EU. Cloudflare can handle requests, the check for bots, short caches, logs and email outside the EU."],
            ["Pirsch (Emvi Software GmbH, Germany)", <>It counts the visits for us and gets what <a href="#visits">the part about visits</a> says. Pirsch says that its servers are at Hetzner Online GmbH in Germany.</>],
            ["KanbanMCP", <>We make it too. The page <a href="/progress">What we're building</a> shows our board in a frame from kanbanmcp.com. When you open that page, your browser loads the board from there, so KanbanMCP gets your IP address and the name of our website. The board sets no cookie and stores nothing in your browser when it opens. No other page of this website loads it.</>],
            ["The host of our inbox", <><Known fact="inbox" />. It handles messages from the forms and your replies to our emails.</>],
          ]}
        />
        <p>
          Cloudflare can add a header called <code>nel</code> to our pages. It asks your browser to tell Cloudflare when a page fails to load. Those reports go to Cloudflare and not to us, and our code doesn't set the header.
        </p>
        <p>The website sends your data to no one else.</p>
      </Part>

      <Part title="How long it's kept" id="time">
        <Lines
          of={[
            ["Statistics of visits, at Pirsch", "Until we delete them"],
            ["The text about your browser, at Pirsch", "Pirsch says up to 30 days"],
            ["Your IP address, at Pirsch", "Pirsch says that it doesn't store it"],
            ["The number of messages from each form", "Until the night after that day"],
            ["The check for bots, at Cloudflare", "We keep nothing of it. Cloudflare's addendum about the check doesn't say how long it keeps the signals."],
            ["The email from a form", <Known fact="mails" />],
            ["Your entry on the mailing list", <>As long as <a href="#list">the part about our emails</a> says. Cloudflare then keeps a history of our database for up to 30 days in case we have to repair it, and we don't use it to bring you back.</>],
            ["Cloudflare's log of the emails it delivered", "About a month"],
            ["Your replies to our emails", "Until you ask us to delete them"],
          ]}
        />
      </Part>

      <Part title="The legal grounds" id="grounds">
        <p>
          <b>This part is a draft that a lawyer still has to read.</b> The articles are those of the EU's General Data Protection Regulation.
        </p>
        <Lines
          of={[
            ["Showing you the pages", "Our legitimate interest in running the website. Article 6(1)(f)."],
            ["Counting visits with Pirsch", "Our legitimate interest in knowing which pages people read and how they find us. Article 6(1)(f). The lawyer also has to say whether this count, and the script looking for that one setting in your browser, needs your yes first."],
            ["The license form", "You ask us for something before a contract. Article 6(1)(b)."],
            ["The showcase form and the contact form", "Our legitimate interest in answering you. Article 6(1)(f)."],
            ["The check for bots in the forms", "Our legitimate interest in keeping programs out of our forms. Article 6(1)(f). The lawyer also has to say whether reading signals of your device for it needs your yes first."],
            ["A request about your rights", "The law says that we have to answer it. Article 6(1)(c)."],
            ["The mailing list", "Your yes to each kind of email, which you can take back at any time. Article 6(1)(a)."],
            ["Keeping an address for 3 days until it's confirmed", "Our legitimate interest in asking whether the sign-up was really yours. Article 6(1)(f)."],
            ["Data that Cloudflare and Google handle outside the EU", "Not settled yet. The lawyer has to name the ground."],
          ]}
        />
      </Part>

      <Part title="Your rights" id="rights">
        <p>
          You can ask us for a copy of your data, and to correct it, delete it or stop using it for a while. You can also ask for what you sent us as a file. Write to <Contact />. We normally have one month to answer.
        </p>
        <p>If we change this notice in an important way, we say so at the top of this page and change the date.</p>
        <p>
          You can object to anything we do because of a legitimate interest. For the visits you don't have to write to us: turn on Do Not Track or Global Privacy Control, if your browser has one of them. Then Pirsch's script doesn't load, and Pirsch gets nothing about your visits.
        </p>
        <p>
          You can complain to a data protection authority, where you live or in our country, <Known fact="country" />. Whether a form goes through is decided automatically, for example by <a href="#bots">the check for bots</a>. Nothing else about you is.
        </p>
        <p className="changed">Last changed on 28 December 2026.</p>
      </Part>
    </>
  ),
};
