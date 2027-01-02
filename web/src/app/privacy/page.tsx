import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Privacy' };

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-[72ch] space-y-4 px-4 pt-10 sm:px-8 [&_h2]:pt-4 [&_h2]:text-[min(1.875rem,13vw)]">
      <h1 className="title-big sign">Privacy</h1>
      <p>
        SeatRush is a demonstration. The events are fictitious and no real money is charged, so you can use an
        invented name.
      </p>
      <h2>What is stored</h2>
      <p>
        When you enter a line or reserve seats, this site creates one cookie with a random number. It is only
        used to know which seats are yours. It ends after 24 hours, and each reservation or payment starts the
        24 hours again. The server keeps a scrambled version of that number, never the original.
      </p>
      <p>
        When you enter a line, the server keeps the same scrambled number, your place and the last moment your
        page was open. This leaves the line one hour after the last person closes the page. A copy can stay
        longer in the file that Redis uses to recover. When you go in, a second cookie works as your pass for
        10 minutes. Neither of them says who you are.
      </p>
      <p>
        When you reserve, the server stores the seats, the price type and the time, even if you do not pay.
        When you pay, it also stores the name you type and the time of the purchase. The simulated bank
        receives the amount, a random number, the time limit and the answer you chose for the test, never your
        name or your seats.
      </p>
      <p>
        The seats you are still choosing stay in this browser tab and disappear when you close it. There is no
        tracking, advertising or service from another company.
      </p>
      <h2>Organizers</h2>
      <p>
        An organizer has a user name and a password, never an e-mail or a real name. The server keeps only a
        scrambled version of the password. Signing in creates a cookie that lasts 12 hours or until signing
        out. The user name typed in a sign-in is kept for about one hour, to slow down whoever tries to guess
        a password. Organizers see totals, never the name or the ticket of a buyer.
      </p>
      <h2>Half price</h2>
      <p>
        You declare that you have the right to the discount. The site does not ask for the reason or a
        document, which you would show at the door.
      </p>
      <h2>For how long</h2>
      <p>
        The name, the cookie number, the access code and the ticket codes are erased 30 days after the event.
        What remains does not identify anyone. This is a demonstration, and when it starts again its events
        get new dates, so the 30 days start again too.
      </p>
      <h2>Your choices</h2>
      <p>
        The page of a purchase shows the name, the seats, the prices and when you bought. This browser opens
        it while the cookie exists, and the private link opens it until the data is erased. For a correction
        or to erase it before that time, open a request in the{' '}
        <a href="https://github.com/KlebersonDuarte/SeatRush/issues" className="text-link">
          project repository
        </a>{' '}
        with only the order number, because that page is public.
      </p>
    </article>
  );
}
