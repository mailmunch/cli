// Every command that is one Mailmunch tool, as data: help, parsing and the call all come from here.
// test/contract.test.mjs checks each tool name and input against the server's own list (test/server.json).
import type { Access } from './auth.js';

type Kind = 'text' | 'id' | 'ids' | 'texts' | 'number' | 'flag' | 'onoff' | 'choice' | 'pairs' | 'points';
export interface Opt {
  flag: string;
  kind: Kind;
  /** The tool input it fills. "buttons.text" fills buttons[slot].text; "conditions.x" nests. */
  to: string;
  help: string;
  choices?: string[];
  required?: boolean;
  /** What the value looks like in help. */
  value?: string;
}
export interface Arg {
  name: string;
  kind: 'text' | 'id' | 'ids';
  to: string;
  optional?: boolean;
}
export interface Command {
  path: [string, string];
  summary: string;
  tool: string;
  access: Access;
  site?: boolean;
  args?: Arg[];
  opts?: Opt[];
  fixed?: Record<string, unknown>;
  /** For things the server does at once but the CLI treats as sending: the plan is made here. */
  localPlan?: (a: Record<string, any>) => string;
  /** The server shows a plan first (always, or 'live' = only when the thing is live). */
  plan?: true | 'live';
  notes?: string;
  example: string;
  next?: (d: Record<string, any>) => string[];
}

const o = (flag: string, kind: Kind, to: string, help: string, extra: Partial<Opt> = {}): Opt => ({ flag, kind, to, help, ...extra });
const id = (name: string, to: string): Arg => ({ name, kind: 'id', to });
const days = o('days', 'number', 'days', 'How many days back to look (default 30).');
const color = (what: string, flag: string, to: string) => o(flag, 'text', to, what, { value: '#rrggbb' });

const SLOTS = 'SLOT is a block name such as %, listed by the get command. Repeat the option to change several.';
const slotOpts = (example: string): Opt[] => [
  o('text', 'pairs', 'texts', `New words for a block. ${SLOTS.replace('%', example)}`, { value: 'SLOT=WORDS' }),
  o('image', 'pairs', 'images', 'New picture for a block (an https address).', { value: 'SLOT=URL' }),
  o('button-text', 'pairs', 'buttons.text', 'New words on a button.', { value: 'SLOT=WORDS' }),
  o('button-link', 'pairs', 'buttons.url', 'Where a button goes.', { value: 'SLOT=URL' }),
];

const removal = (group: string, kind: string, extra: Partial<Command> = {}): Command => ({
  path: [group, 'delete'],
  summary: `Delete one ${kind.replace('_', ' ')} for good.`,
  tool: 'delete_item',
  access: 'publish',
  plan: true,
  site: true,
  fixed: { kind },
  args: [id(`${kind.replace('_', '-')}-id`, 'id')],
  example: `mailmunch ${group} delete 123`,
  ...extra,
});

export const COMMANDS: Command[] = [
  // ------------------------------------------------------------------ sites
  {
    path: ['sites', 'create'], summary: 'Add a site (a website or brand with its own contacts, forms and emails).', tool: 'create_site', access: 'draft',
    args: [{ name: 'domain', kind: 'text', to: 'domain' }], opts: [o('name', 'text', 'name', 'What to call it.')],
    example: 'mailmunch sites create acme.com --name "Acme"', next: (d) => [`mailmunch sites use ${d.siteId}`],
  },
  { path: ['sites', 'limits'], summary: "The site's plan, and what it can and can't do.", tool: 'get_account_limits', access: 'read', site: true, example: 'mailmunch sites limits' },
  { path: ['sites', 'settings'], summary: "The site's name, address and notification email.", tool: 'get_site_settings', access: 'read', site: true, example: 'mailmunch sites settings' },
  {
    path: ['sites', 'update'], summary: 'Change site settings, including the postal address shown in email footers.', tool: 'update_site_settings', access: 'draft', site: true,
    opts: [
      o('name', 'text', 'name', 'Site name.'), o('website', 'text', 'website', 'Website address.'), o('company', 'text', 'companyName', 'Business name.'),
      o('address', 'text', 'address1', 'Street address.'), o('address2', 'text', 'address2', 'Second address line.'), o('city', 'text', 'city', 'City.'),
      o('state', 'text', 'state', 'State or region.'), o('zip', 'text', 'zip', 'Postal code.'), o('country', 'text', 'country', 'Country.'),
      o('notify', 'text', 'notificationEmail', 'Where Mailmunch sends notifications.', { value: 'EMAIL' }),
    ],
    example: 'mailmunch sites update --company "Acme" --address "1 Main St" --city Austin --state TX --zip 78701 --country "United States"',
  },
  { path: ['sites', 'install-code'], summary: 'The code that goes on the website so its forms can show.', tool: 'get_install_code', access: 'read', site: true, example: 'mailmunch sites install-code' },

  // --------------------------------------------------------------- contacts
  {
    path: ['contacts', 'list'], summary: 'Find contacts. With no options, the newest ones.', tool: 'search_contacts', access: 'read', site: true,
    opts: [
      o('email', 'text', 'conditions.emailContains', 'Part of the email address.'), o('list', 'ids', 'conditions.inListIds', 'In any of these lists.', { value: 'LIST-ID' }),
      o('tag', 'ids', 'conditions.hasTagIds', 'Has any of these tags (ids from: mailmunch tags list).', { value: 'TAG-ID' }),
      o('status', 'choice', 'conditions.status', 'Subscription status.', { choices: ['ACTIVE', 'UNSUBSCRIBED', 'FAILED', 'COLD'] }),
      o('joined-days', 'number', 'conditions.joinedWithinDays', 'Joined in the last N days.'), o('opened-days', 'number', 'conditions.openedWithinDays', 'Opened an email in the last N days.'),
      o('clicked-days', 'number', 'conditions.clickedWithinDays', 'Clicked an email in the last N days.'), o('not-opened-days', 'number', 'conditions.notOpenedWithinDays', 'Has not opened an email in the last N days.'),
      o('limit', 'number', 'limit', 'How many to show, 1 to 25 (default 10).'), o('cursor', 'text', 'nextCursor', 'Show the next page: the "nextCursor" of the page before.'),
    ],
    example: 'mailmunch contacts list --email "@acme.com" --limit 5',
  },
  { path: ['contacts', 'get'], summary: 'One contact: lists, tags, fields and recent activity.', tool: 'get_contact', access: 'read', site: true, args: [id('contact-id', 'contactId')], example: 'mailmunch contacts get 123' },
  {
    path: ['contacts', 'add'], summary: 'Add one contact. Sends them nothing.', tool: 'add_contact', access: 'draft', site: true, args: [{ name: 'email', kind: 'text', to: 'email' }],
    opts: [
      o('list', 'ids', 'listIds', 'Put them on this list. Repeat for more.', { value: 'LIST-ID' }), o('tag', 'texts', 'tags', 'Give them this tag, by name (made if new). Repeat for more.', { value: 'NAME' }),
      o('field', 'pairs', 'fields', 'A field value, by its slug (see: mailmunch contacts fields). Repeat for more.', { value: 'SLUG=VALUE' }),
    ],
    example: 'mailmunch contacts add sam@example.com --list 12 --tag vip --field first_name=Sam', next: (d) => (d.contactId ? [`mailmunch contacts get ${d.contactId}`] : []),
  },
  {
    path: ['contacts', 'update'], summary: "Change a contact's field values.", tool: 'update_contact', access: 'draft', site: true, args: [id('contact-id', 'contactId')],
    opts: [o('field', 'pairs', 'fields', 'SLUG= with nothing after it clears the value. Repeat for more.', { value: 'SLUG=VALUE', required: true })], example: 'mailmunch contacts update 123 --field first_name=Sam',
  },
  { path: ['contacts', 'fields'], summary: 'The fields a contact can have, with the slug to use for each.', tool: 'list_custom_fields', access: 'read', site: true, example: 'mailmunch contacts fields' },
  removal('contacts', 'contact'),

  // ------------------------------------------------------------------ lists
  { path: ['lists', 'list'], summary: 'Contact lists, biggest first.', tool: 'list_lists', access: 'read', site: true, example: 'mailmunch lists list' },
  {
    path: ['lists', 'create'], summary: 'Make an empty list.', tool: 'create_list', access: 'draft', site: true, args: [{ name: 'name', kind: 'text', to: 'name' }],
    opts: [o('double-opt-in', 'flag', 'doubleOptIn', 'People must click a link in an email to join.')], example: 'mailmunch lists create "Newsletter"', next: (d) => [`mailmunch contacts add EMAIL --list ${d.listId}`],
  },
  { path: ['lists', 'rename'], summary: 'Rename a list.', tool: 'rename_list', access: 'draft', site: true, args: [id('list-id', 'listId'), { name: 'name', kind: 'text', to: 'name' }], example: 'mailmunch lists rename 12 "VIP customers"' },
  { path: ['lists', 'add'], summary: "Put existing contacts on a list. Doesn't send the list's welcome email.", tool: 'change_lists', access: 'draft', fixed: { action: 'add' }, args: [id('list-id', 'listId'), { name: 'contact-id', kind: 'ids', to: 'contactIds' }], example: 'mailmunch lists add 12 101 102' },
  { path: ['lists', 'remove'], summary: "Take contacts off a list. Doesn't delete or unsubscribe them.", tool: 'change_lists', access: 'draft', fixed: { action: 'remove' }, args: [id('list-id', 'listId'), { name: 'contact-id', kind: 'ids', to: 'contactIds' }], example: 'mailmunch lists remove 12 101' },
  removal('lists', 'list', { opts: [o('move-contacts-to', 'id', 'moveContactsToListId', 'Move its contacts to this list first.', { value: 'LIST-ID' })] }),

  // ------------------------------------------------------------------- tags
  { path: ['tags', 'list'], summary: 'Tags, most used first.', tool: 'list_tags', access: 'read', site: true, opts: [o('search', 'text', 'search', 'Part of the name.')], example: 'mailmunch tags list' },
  { path: ['tags', 'add'], summary: 'Tag contacts. A new tag is made if needed.', tool: 'change_tags', access: 'draft', fixed: { action: 'add' }, args: [{ name: 'tag-name', kind: 'text', to: 'tag' }, { name: 'contact-id', kind: 'ids', to: 'contactIds' }], example: 'mailmunch tags add vip 101 102' },
  { path: ['tags', 'remove'], summary: 'Take a tag off contacts.', tool: 'change_tags', access: 'draft', fixed: { action: 'remove' }, args: [{ name: 'tag-name', kind: 'text', to: 'tag' }, { name: 'contact-id', kind: 'ids', to: 'contactIds' }], example: 'mailmunch tags remove vip 101' },
  { path: ['tags', 'rename'], summary: 'Rename a tag.', tool: 'rename_tag', access: 'draft', site: true, args: [id('tag-id', 'tagId'), { name: 'name', kind: 'text', to: 'name' }], example: 'mailmunch tags rename 7 "Top customers"' },
  removal('tags', 'tag'),

  // ------------------------------------------------------------------ forms
  { path: ['forms', 'list'], summary: 'Sign-up forms and popups, and whether each is on.', tool: 'list_forms', access: 'read', site: true, opts: [o('only-on', 'flag', 'onlyOn', 'Only the ones switched on.')], example: 'mailmunch forms list' },
  { path: ['forms', 'get'], summary: 'One form: settings, words by slot, and its embed code.', tool: 'get_form', access: 'read', args: [id('form-id', 'formId')], example: 'mailmunch forms get 45' },
  {
    path: ['forms', 'templates'], summary: 'Ready-made designs to start from.', tool: 'list_form_templates', access: 'read', site: true,
    opts: [o('type', 'choice', 'type', 'Which kind of form.', { choices: ['popup', 'embedded', 'topbar', 'slidein'], required: true }), o('search', 'text', 'search', 'Words such as "discount" or "holiday".')], example: 'mailmunch forms templates --type popup --search discount',
  },
  {
    path: ['forms', 'create'], summary: 'Make a popup or other sign-up form. It starts switched off.', tool: 'create_form', access: 'draft', site: true,
    opts: [
      o('type', 'choice', 'type', 'popup, embedded in the page, a bar at the top, or a slide-in.', { choices: ['popup', 'embedded', 'topbar', 'slidein'], required: true }),
      o('headline', 'text', 'headline', 'The big words, about 2 to 6 of them.', { required: true }), o('description', 'text', 'description', 'One or two short sentences.'),
      o('button', 'text', 'buttonText', 'Words on the button.'), o('name', 'text', 'name', 'Your own name for it.'),
      o('list', 'id', 'listId', 'List the sign-ups go into. Left out: a new list is made, named after it.', { value: 'LIST-ID' }),
      o('success-headline', 'text', 'successHeadline', 'Big words after signing up.'), o('success-message', 'text', 'successMessage', 'Shown after signing up.'),
      o('template', 'id', 'templateId', 'Start from a design (see: mailmunch forms templates). Left out: a clean design is made from your words.', { value: 'TEMPLATE-ID' }),
      o('ask-name', 'flag', 'askName', 'Ask for a name too (without --template).'), o('image', 'text', 'imageUrl', 'Picture above the headline (without --template).', { value: 'URL' }),
      color('Button colour (without --template).', 'color', 'brandColor'), color('Background colour (without --template).', 'background', 'backgroundColor'),
    ],
    notes: 'Can take up to a minute while Mailmunch builds the design. To see or change when it appears (page load, scroll, about to leave): mailmunch forms get, mailmunch forms settings.',
    example: 'mailmunch forms create --type popup --headline "Get 10% off" --description "Join our list." --button "Send my code"',
    next: (d) => (d.formId ? [`mailmunch forms get ${d.formId}`, ...(d.templateTextKept?.length ? [`mailmunch forms edit ${d.formId} --text SLOT="WORDS"     (the design still shows its own words)`] : []), `mailmunch forms on ${d.formId}     (when the owner wants it live)`] : []),
  },
  { path: ['forms', 'edit'], summary: "Change a form's words, pictures and buttons.", tool: 'edit_form', access: 'draft', plan: 'live', args: [id('form-id', 'formId')], opts: [...slotOpts('form.u_content_text_3'), o('button', 'text', 'formButtonText', "Words on the form's sign-up button.")], example: 'mailmunch forms edit 45 --text form.u_content_text_3="Hello there"' },
  {
    path: ['forms', 'settings'], summary: 'Change when and where a form shows.', tool: 'update_form_settings', access: 'draft', args: [id('form-id', 'formId')],
    opts: [
      o('name', 'text', 'name', 'Your own name for it.'), o('list', 'id', 'listId', 'List the sign-ups go into.', { value: 'LIST-ID' }),
      o('page-load', 'onoff', 'showOnPageLoad', 'Popups: show it after the page loads, once --delay has passed.'), o('delay', 'number', 'delaySeconds', 'Seconds to wait after the page loads. Only counts while --page-load is on.'),
      o('page-scroll', 'onoff', 'showOnScroll', 'Popups: show it once a visitor scrolls down to --scroll.'), o('scroll', 'number', 'scrollPercent', 'How far down the page (percent). On a popup this also turns --page-scroll on.'),
      o('exit-intent', 'onoff', 'exitIntent', 'Popups: show it when a visitor is about to leave.'),
      o('mobile', 'onoff', 'showOnMobile', 'Show it on phones.'), o('tablet', 'onoff', 'showOnTablet', 'Show it on tablets.'), o('desktop', 'onoff', 'showOnDesktop', 'Show it on computers.'),
    ],
    notes: "Never switches a form on or off. If the form is already on, visitors get the new settings at once. A popup has three separate triggers (page load, scroll, about to leave) and the first to happen shows it; the ones you leave out stay as they are. Only when a visitor is about to leave: --page-load off --page-scroll off --exit-intent on. A slide-in always shows on scroll; top bars and embedded forms always show on page load.",
    example: 'mailmunch forms settings 45 --page-load off --page-scroll off --exit-intent on',
  },
  { path: ['forms', 'on'], summary: 'Switch a form on, so visitors see it.', tool: 'switch_form', access: 'publish', plan: true, fixed: { on: true }, args: [id('form-id', 'formId')], notes: "Visitors see it only if Mailmunch's code is on the website (see: mailmunch sites install-code). The CLI can't check that.", example: 'mailmunch forms on 45' },
  { path: ['forms', 'off'], summary: 'Switch a form off.', tool: 'switch_form', access: 'publish', plan: true, fixed: { on: false }, args: [id('form-id', 'formId')], example: 'mailmunch forms off 45' },
  removal('forms', 'form'),

  // ------------------------------------------------------------------ pages
  { path: ['pages', 'list'], summary: 'Landing pages, and whether each is live.', tool: 'list_landing_pages', access: 'read', site: true, opts: [o('only-live', 'flag', 'onlyLive', 'Only published ones.')], example: 'mailmunch pages list' },
  { path: ['pages', 'get'], summary: 'One landing page: address, settings, and words by slot.', tool: 'get_landing_page', access: 'read', args: [id('page-id', 'landingPageId')], example: 'mailmunch pages get 67' },
  { path: ['pages', 'templates'], summary: 'Ready-made designs to start from.', tool: 'list_landing_page_templates', access: 'read', site: true, opts: [o('search', 'text', 'search', 'Words such as "webinar" or "bakery".')], example: 'mailmunch pages templates --search webinar' },
  {
    path: ['pages', 'create'], summary: 'Make a landing page with a sign-up form. It starts unpublished.', tool: 'create_landing_page', access: 'draft', site: true,
    opts: [
      o('headline', 'text', 'headline', 'The big words, about 2 to 8 of them.', { required: true }), o('subheadline', 'text', 'subheadline', 'One sentence under it.'), o('button', 'text', 'formButtonText', 'Words on the sign-up button.'),
      o('paragraph', 'texts', 'paragraphs', 'A paragraph (without --template). Repeat for more.', { value: 'TEXT' }), o('bullet', 'texts', 'bullets', 'A bullet point (without --template). Repeat for more.', { value: 'TEXT' }),
      o('feature', 'points', 'features', 'A short titled point (without --template). Repeat, 2 to 6 look best.', { value: '"TITLE: TEXT"' }), o('features-title', 'text', 'featuresTitle', 'Words above the features.'),
      o('name', 'text', 'name', 'Your own name for it.'), o('list', 'id', 'listId', 'List the sign-ups go into. Left out: a new list is made, named after it.', { value: 'LIST-ID' }),
      o('success-headline', 'text', 'successHeadline', 'Big words on the thank-you page.'), o('success-message', 'text', 'successMessage', 'Shown on the thank-you page.'),
      o('template', 'id', 'templateId', 'Start from a design (see: mailmunch pages templates).', { value: 'TEMPLATE-ID' }), o('logo', 'text', 'logoUrl', 'Logo (without --template).', { value: 'URL' }), o('image', 'text', 'heroImageUrl', 'Big picture (without --template).', { value: 'URL' }),
      o('footer', 'text', 'footer', 'Small print at the bottom (without --template).'), o('ask-name', 'flag', 'askName', 'Ask for a name too (without --template).'), color('Button colour (without --template).', 'color', 'brandColor'), color('Colour of the top section (without --template).', 'background', 'backgroundColor'),
    ],
    notes: 'Can take up to a minute while Mailmunch builds the design.', example: 'mailmunch pages create --headline "Spring baking class" --subheadline "Four Saturdays in May." --button "Save my seat"',
    next: (d) => (d.landingPageId ? [`mailmunch pages get ${d.landingPageId}`, `mailmunch pages publish ${d.landingPageId}     (when the owner wants it live)`] : []),
  },
  { path: ['pages', 'edit'], summary: "Change a landing page's words, pictures and buttons.", tool: 'edit_landing_page', access: 'draft', plan: 'live', args: [id('page-id', 'landingPageId')], opts: [...slotOpts('main.u_content_text_3'), o('button', 'text', 'formButtonText', 'Words on the sign-up button.'), o('add-signup-form', 'flag', 'addSignupForm', 'Add a sign-up form if the page has none.')], example: 'mailmunch pages edit 67 --text main.u_content_text_3="Hello there"' },
  {
    path: ['pages', 'settings'], summary: "Change a landing page's name, list, address or search listing.", tool: 'update_landing_page_settings', access: 'draft', args: [id('page-id', 'landingPageId')],
    opts: [o('name', 'text', 'name', 'Your own name for it.'), o('list', 'id', 'listId', 'List the sign-ups go into.', { value: 'LIST-ID' }), o('slug', 'text', 'slug', 'Last part of the address, like spring-sale.'), o('seo-title', 'text', 'seoTitle', 'Title in search results.'), o('seo-description', 'text', 'seoDescription', 'Text in search results.')],
    notes: 'If the page is already live, the change shows at once.', example: 'mailmunch pages settings 67 --slug spring-sale',
  },
  { path: ['pages', 'publish'], summary: 'Put a landing page live.', tool: 'switch_landing_page', access: 'publish', plan: true, site: true, fixed: { on: true }, args: [id('page-id', 'landingPageId')], example: 'mailmunch pages publish 67' },
  { path: ['pages', 'unpublish'], summary: 'Take a landing page down.', tool: 'switch_landing_page', access: 'publish', plan: true, site: true, fixed: { on: false }, args: [id('page-id', 'landingPageId')], example: 'mailmunch pages unpublish 67' },
  removal('pages', 'landing_page', { args: [id('page-id', 'id')] }),

  // ----------------------------------------------------------------- emails
  {
    path: ['emails', 'list'], summary: 'Recent emails, with their status and numbers.', tool: 'list_emails', access: 'read', site: true,
    opts: [o('kind', 'choice', 'kind', 'One-off emails or welcome emails.', { choices: ['broadcast', 'welcome'] }), o('status', 'choice', 'status', 'Only this status.', { choices: ['draft', 'scheduled', 'queued', 'sending', 'completed', 'active', 'paused'] }), o('limit', 'number', 'limit', 'How many to show, 1 to 25 (default 10).')], example: 'mailmunch emails list --status draft',
  },
  { path: ['emails', 'get'], summary: 'One email: audience, sender, preview link, and words by slot.', tool: 'get_email', access: 'read', args: [id('email-id', 'emailId')], example: 'mailmunch emails get 89' },
  { path: ['emails', 'templates'], summary: 'Ready-made designs to start from.', tool: 'list_email_templates', access: 'read', site: true, opts: [o('search', 'text', 'search', 'Words such as "sale" or "newsletter".')], example: 'mailmunch emails templates --search sale' },
  {
    path: ['emails', 'draft'], summary: 'Write a draft email. Never sends.', tool: 'draft_email', access: 'draft', site: true,
    opts: [
      o('subject', 'text', 'subject', 'Subject line.', { required: true }), o('heading', 'text', 'heading', 'Big words at the top of the email.', { required: true }), o('paragraph', 'texts', 'paragraphs', 'A paragraph. Repeat for more, up to 8.', { required: true, value: 'TEXT' }),
      o('list', 'ids', 'listIds', 'Who it goes to (or, for a welcome email, the list that triggers it). Repeat for more.', { value: 'LIST-ID' }), o('kind', 'choice', 'kind', 'broadcast = a one-off email (the default). welcome = sent to people as they join the list.', { choices: ['broadcast', 'welcome'] }),
      o('preheader', 'text', 'preheader', 'Grey preview line in the inbox.'), o('button-text', 'text', 'buttonText', 'Words on a button.'), o('button-link', 'text', 'buttonUrl', 'Where the button goes.', { value: 'URL' }), o('bullet', 'texts', 'bullets', 'A bullet point. Repeat for more.', { value: 'TEXT' }),
      o('highlight', 'text', 'highlight', 'Something shown large, such as a discount code.'), o('sign-off', 'text', 'signOff', 'Closing line.'), color('Button and accent colour.', 'color', 'brandColor'),
      o('from', 'text', 'fromEmail', 'Sender address, already verified (see: mailmunch senders list).', { value: 'EMAIL' }), o('from-name', 'text', 'fromName', 'Sender name.'), o('segment', 'ids', 'segmentIds', 'Send to this segment.', { value: 'SEGMENT-ID' }),
      o('template', 'id', 'templateId', 'Start from a design (see: mailmunch emails templates).', { value: 'TEMPLATE-ID' }), o('revise', 'id', 'emailId', 'Rewrite this draft instead of making a new one.', { value: 'EMAIL-ID' }), o('name', 'text', 'name', 'Your own name for it.'),
    ],
    example: 'mailmunch emails draft --subject "We\'re open late" --heading "Open until 9 this week" --paragraph "Drop by after work." --list 12',
    next: (d) => (d.emailId ? [`mailmunch emails get ${d.emailId}     (preview link)`, `mailmunch emails test ${d.emailId} --to SENDER@YOUR-DOMAIN.COM     (a verified address, see: mailmunch senders list)`] : []),
  },
  { path: ['emails', 'edit'], summary: "Change a draft email's words, pictures and buttons.", tool: 'edit_email', access: 'draft', site: true, args: [id('email-id', 'emailId')], opts: slotOpts('email.u_content_text_3'), example: 'mailmunch emails edit 89 --text email.u_content_text_3="Hello there"' },
  {
    path: ['emails', 'test'], summary: "Send a test copy to one of the site's verified sender addresses.", tool: 'send_test_email', access: 'draft', site: true, args: [id('email-id', 'emailId')], opts: [o('to', 'texts', 'to', 'A verified sender address (see: mailmunch senders list). Repeat for up to 5.', { required: true, value: 'EMAIL' })],
    localPlan: (a) => `Plan: send a test copy of email #${a.emailId} to ${a.to.join(', ')}. No contact gets it.`, example: 'mailmunch emails test 89 --to me@acme.com',
  },
  {
    path: ['emails', 'send'], summary: 'Send a broadcast now, or schedule it.', tool: 'send_broadcast', access: 'publish', plan: true, site: true, args: [id('email-id', 'emailId')],
    opts: [o('at', 'text', 'sendAt', 'Schedule it for this local time. Left out: send now.', { value: '"YYYY-MM-DD HH:MM"' }), o('timezone', 'text', 'timezone', 'Needed with --at, such as America/New_York.')], example: 'mailmunch emails send 89 --at "2027-03-01 09:00" --timezone America/New_York',
  },
  { path: ['emails', 'cancel'], summary: 'Stop a scheduled broadcast. It becomes a draft again.', tool: 'cancel_scheduled_broadcast', access: 'publish', plan: true, site: true, args: [id('email-id', 'emailId')], example: 'mailmunch emails cancel 89' },
  { path: ['emails', 'welcome-on'], summary: 'Switch a welcome email on.', tool: 'switch_welcome_email', access: 'publish', plan: true, site: true, fixed: { on: true }, args: [id('email-id', 'emailId')], example: 'mailmunch emails welcome-on 90' },
  { path: ['emails', 'welcome-off'], summary: 'Switch a welcome email off.', tool: 'switch_welcome_email', access: 'publish', plan: true, site: true, fixed: { on: false }, args: [id('email-id', 'emailId')], example: 'mailmunch emails welcome-off 90' },
  removal('emails', 'email'),

  // ---------------------------------------------------------------- senders
  { path: ['senders', 'list'], summary: 'Addresses emails can come from, and whether each is verified.', tool: 'list_senders', access: 'read', site: true, example: 'mailmunch senders list' },
  {
    path: ['senders', 'add'], summary: 'Add an address emails can come from. Its owner gets an email with a link to click.', tool: 'add_sender', access: 'draft', site: true, args: [{ name: 'email', kind: 'text', to: 'email' }], opts: [o('name', 'text', 'senderName', 'Sender name.')],
    localPlan: (a) => `Plan: add ${a.email} as a sender. Mailmunch emails that address a link; whoever reads that inbox clicks it to verify.`, example: 'mailmunch senders add hello@acme.com --name "Acme"',
  },
  { path: ['senders', 'default'], summary: 'Choose which verified address new emails start from.', tool: 'set_default_sender', access: 'draft', site: true, args: [{ name: 'email', kind: 'text', to: 'email' }], example: 'mailmunch senders default hello@acme.com' },

  // ---------------------------------------------------------------- reports
  { path: ['reports', 'overview'], summary: 'How the site is doing: contacts, recent emails, form sign-ups.', tool: 'get_account_overview', access: 'read', site: true, opts: [days], example: 'mailmunch reports overview --days 7' },
  { path: ['reports', 'email'], summary: 'One sent email: opens, clicks, unsubscribes, top links.', tool: 'get_email_report', access: 'read', site: true, args: [id('email-id', 'emailId')], example: 'mailmunch reports email 89' },
  { path: ['reports', 'top-emails'], summary: 'The best performing emails.', tool: 'top_emails', access: 'read', site: true, example: 'mailmunch reports top-emails' },
  { path: ['reports', 'forms'], summary: 'Views and sign-ups for one form, or all of them.', tool: 'get_form_report', access: 'read', site: true, opts: [o('form', 'id', 'formId', 'Only this form.', { value: 'FORM-ID' }), days], example: 'mailmunch reports forms --days 7' },
  { path: ['reports', 'growth'], summary: 'How many contacts joined lately.', tool: 'get_list_growth', access: 'read', site: true, opts: [o('list', 'id', 'listId', 'Only this list.', { value: 'LIST-ID' }), days], example: 'mailmunch reports growth --days 30' },
];

export const GROUPS: [string, string][] = [
  ['sites', 'Websites or brands on the account, and which one to work on'],
  ['contacts', 'People: find, add, update, delete'],
  ['lists', 'Contact lists'],
  ['tags', 'Labels on contacts'],
  ['forms', 'Popups and other sign-up forms'],
  ['pages', 'Landing pages'],
  ['emails', 'Broadcasts and welcome emails'],
  ['senders', 'Addresses emails can come from'],
  ['reports', 'Numbers'],
];

/** Server messages name its tools and inputs; say the CLI's own words instead. */
const TOOL_WORDS = new Map<string, string>();
for (const c of COMMANDS) if (!TOOL_WORDS.has(c.tool)) TOOL_WORDS.set(c.tool, `"mailmunch ${c.path.join(' ')}"`);
TOOL_WORDS.set('delete_item', 'the delete command');
TOOL_WORDS.set('list_sites', '"mailmunch sites list"');
TOOL_WORDS.set('switch_form', '"mailmunch forms on"/"off"');
TOOL_WORDS.set('switch_landing_page', '"mailmunch pages publish"/"unpublish"');
const FLAG_WORDS = new Map<string, string>();
for (const c of COMMANDS) for (const x of c.opts ?? []) if (/[A-Z]/.test(x.to) && !x.to.includes('.')) FLAG_WORDS.set(x.to, `--${x.flag}`);
FLAG_WORDS.set('emailId', 'the email id');
const swap = (text: string, words: Map<string, string>) => text.replace(/\b[a-z]+(?:_[a-z]+|[A-Z][a-z]+)+\b/g, (w) => words.get(w) ?? w);
export const inCliWords = (text: string) => swap(swap(text, TOOL_WORDS), FLAG_WORDS);

export const findCommand = (group: string, action: string) => COMMANDS.find((c) => c.path[0] === group && c.path[1] === action);
