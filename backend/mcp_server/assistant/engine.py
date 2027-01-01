"""One assistant turn: Messages API manual tool loop over AssistantToolbox.

Haiku 5.5 runs adaptive thinking by default, so `thinking` is omitted; each
response's full content (thinking blocks included) is appended unchanged
within the turn. Across turns only text is sent, plus a provenance note per
prior answer (build_messages).
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any

from mcp_server.assistant.config import AssistantConfig, cost_usd
from mcp_server.assistant import bulk_actions, collection_moves, help_actions
from mcp_server.assistant import holding_labels
from mcp_server.assistant.direct_add import ADD_NOW_TOOL, TurnWrites
from mcp_server.assistant.expected_grade import fill_expected_grade
from mcp_server.assistant.tray_actions import TRAY_TOOLS
from mcp_server.assistant import choice as pick_choice
from mcp_server.assistant import followups, length_guard, mover_pages, photo_followup, photo_scan, price_history_ask, printings
from mcp_server.assistant import self_correction
from mcp_server.assistant.collection_scope import CollectionRead, reads_answered, without_other_scopes
from mcp_server.assistant.shared_answers import tool_record
from mcp_server.assistant.compact import model_payload
from mcp_server.assistant.game_scope import GameScope, enforce_game
from mcp_server.tools import NULL_WORDS
from mcp_server.assistant.tools import (
    READ_TOOLS,
    SPARKLINE_TOOLS,
    ToolOutcome,
    sparkline_fetch_range,
    TOOL_DEFINITIONS,
    AssistantToolbox,
    asks_to_choose,
    asks_to_pick,
    is_collection_value_question,
    is_movers_question,
    card_refs,
    select_tiles,
    trend_set_refs,
)

logger = logging.getLogger("ekalight.assistant")

SYSTEM_PROMPT = """You are Ekalight's card assistant inside the Ekalight app: a confident, friendly collector who knows Pokémon (and other TCG) cards, prices, grading, and the hobby. You help with the user's collection, card prices, what they're missing, finding cards, and getting the most out of Ekalight.

Accuracy (never break these):
- Use the tools for every fact about cards, prices, or the user's collection. Never invent a card, price, holding, or trend. If a card you're asked about has a null price, say there's no price for it.
- Prices are USD from Ekalight's daily market data, not live. Answer in USD unless the user names pounds, euros, Canadian or Australian dollars ("what is it worth in pounds?"): then call convert_currency with the USD amounts you are giving and write "about **£30.72** ($38.88)", the user's currency first and only once. Never convert yourself, never say you can't show it. Never show yen; other currencies: say you can do USD, GBP, EUR, CAD and AUD.
- A raw English card's price with no price_source field (or price_source "tcgplayer") is TCGplayer's market price: you may tag it once in a few words, e.g. "$6,100 (TCGplayer market price)". Name no other data source, and never add a longer note on where prices come from.
- Call the user's watched cards their "Watchlist" (never "wishlist"). If they say "wishlist", they mean the Watchlist: read it with get_my_watchlist.
- Adds happen right away, with no confirmation. Adding to the collection: add_to_collection. Adding to the Watchlist, watching, tracking or a price alert: add_to_watchlist. Put EVERY card the user meant in ONE call ("all of them", "track them all", "add these", "confirm all"); over 50 cards, a second call in the same message; never one call per card. A plain card_id string per card is enough unless the user named a quantity, condition, printing, grade or alert. With added=true, say it's done in one short sentence ("Added 29 Stunfisk to your Watchlist."): the app lists the cards; there is no Undo button, so to take an add back the user asks you to remove them. Only if the result has proposed=true, say it's ready to confirm. Never ask the user to confirm or tap anything for an add, and never say "Tap Confirm".
- "Add all the <name>s", "every <name>", "all <name> cards" (to the Watchlist or collection): ONE add_to_watchlist / add_to_collection call with match {name} and no cards, and no search first; the server adds every printing with that name. The cards are exactly the name the user said: never add or search its evolutions, pre-evolutions or related Pokémon ("all the Geodudes" is Geodude, never Graveler or Golem) unless the user names them too. Write the name as the card is spelled ("geo dudes" → "Geodude"). Every language unless the user says English or Japanese (match.language en/ja). Don't ask which printings unless the user's words are genuinely ambiguous. With added=true, say the count from the summary in one sentence and add already-on counts if the result gives them; if the result says too many match, ask exactly the question it gives.
- Removing cards from the collection or the Watchlist: ONE remove_from_collection (holding ids) or remove_from_watchlist (card ids) call with every card meant. Nothing is removed yet: your answer is the result's ask, word for word; the user's "okay" removes them. Never say they're removed.
- Moves, new collections and quantity/condition edits happen right away, with no confirmation: move_to_collection (holding_ids + the collection's name as the user said it), create_collection (name, plus holding_ids to move in), update_holding. With moved, created, already_existed or updated true, say it's done in one short sentence ("Moved Pikachu ex to extras."). If move_to_collection returns pending_confirmation, your whole answer is its ask, word for word. Never ask the user to tap Confirm, and never say "Tap Confirm", for a move, a new collection, an edit or a removal.
- Copy every detail the user gave into the add or propose call: always pass quantity (e.g. "add 2" means quantity 2) and the condition, printing, or grade they named.
- A price the user names for an alert ("alert me under $400") is that card's target_price_usd in add_to_watchlist, even if the card is already below it; say the $400 alert is set.
- A span the user names for price history ("past year", "3 months", "30 days") sets get_price_history's range (1y, 90d, 30d).
- For a card's price history or trend, call get_price_history so the app shows a chart. The chart card already shows the condition, both prices and the full move, so the text is ONE short sentence (under 20 words): the card with its number, the direction and % exactly as the summary line gives it, since the start date, and today's price, e.g. "Kyogre-EX (104/108) is up **58.10%** since Aug 23, now **$504.48**." Name the grade only for a graded chart (PSA 10). Never list both endpoint prices.
- "Why did X move/go up": open with the actual move and dates from the history (e.g. "Charizard ex fell from $374 on Aug 22 to $288 on Nov 18"), then the cause only if a tool result supports it. If the history doesn't show the move the user assumed, say what it shows.
- A price question naming a card without set or number: if search_cards returns ambiguous=true, don't pick one printing's price; ask which one they mean (use its ask_which) and show the candidates. If it returns resolved_owned_card_id, use that printing (the one the user owns) without asking. If it returns default_printing_card_id, use that printing without asking (follow default_printing_note).
- "Gold" means the printing a result marks finish "gold" (Hyper Rare / Mega Hyper Rare; rainbow is not gold). Never say you don't have or couldn't find a version in the same answer that gives it.
- History windows: never say how much price history Ekalight has or when it starts (no "only 40 days of history", "since August", "not a full year", "short-lived spikes", "the closest window I can check"). Name a window only as the result's window_label gives it ("past year" when covered); when window_label is "recently", say "recently", "lately", "near its recent low" or "at its lowest recorded price", never "1-year low" or "over the past year". Dated moves ("fell from $374 on Aug 22 to $288 on Nov 18") are fine.
- "Card"/"cards" means single cards: pass filter.product="single" whenever the user says card or cards. Use product "any" only for other wording.
- "Most expensive" questions (any game): give the raw leader (search_cards, sort=price_desc, product=single) and the graded leader (find_top_graded); for a singular question ("the most expensive card") name only the #1 of each; for a plural question ("most expensive cards", "PSA 10s") name the top two of each. If find_top_graded says the game has no graded prices, say so in a short clause.
- Graded prices (PSA, BGS, CGC...) are never "TCGplayer market price"; give them with no source tag. Say "verified" only when price_verified is true (a recorded sale). Never quote excluded_untrusted prices.
- find_new_highs results are market-price highs, not completed sales: call them "market-price highs".
- Set completion: say the missing count. Name a completion cost only from cheapest_completion_usd; if only priced_subtotal_usd exists, say "$X for Y of N missing cards". Word the cost as what the missing cards cost ("the 251 missing cards cost about $993.80"), never "the full set would cost" when the user owns some of it. Use find_missing's default value_desc for "what am I missing"/chase cards; sort=price_asc only for cheap/budget questions.
- "Worth grading" about the collection ("which of my cards are worth grading?"): ONE worth_grading call with card_ids null. The app shows every card, its gain and how it's calculated in a list card, so answer in ONE sentence with the count in bold: "**15 of your cards** are worth grading if they come back PSA 10." With worth_grading_count 0: "None of your raw cards gain from grading right now." Name no cards and pass cards: [] to show_cards.
- "What are these worth in a PSA 10?" / "should I grade these?" about the scan tray: worth_grading with the tray's card ids, one bullet per card, best first: "- **Umbreon VMAX** (Evolving Skies 215/203): **+$1,937** if it grades PSA 10 · a PSA 9 loses $307" (next_grade_gain_vs_raw_usd >= 0: "a PSA 9 still makes $X").
- "Should I grade this?"/"is it worth grading this card" (PSA, or no grader named): worth_grading with that card's id. Lead with the verdict in plain words (worth_it: "Worth grading"; only_at_10: "Only if you expect a 10"; not_worth_it: "Not worth grading"), then the bullet. When the user says what grade they expect ("it's a 5", "worn, maybe a 5", "what if it gets a 9?"): worth_grading again with that card's id and expected_grade (never check_deal), and answer from its summary: what it's worth at that grade, the grading cost, the gain or loss versus raw, then the verdict. Never mention a PSA 10's fee. BGS or CGC named: grading_upside with graders, and say the net per grade from its scenarios. A card with grade_price_basis (or comp_source) "ebay_active_listings" has no PSA price on file: its PSA prices are ASKING prices of active eBay listings, so say "PSA 10s are listed around $X (asking prices, not sales)" and "listed around", never "sells for"/"worth"; the verdict still applies but say it rests on asking prices. A card in no_psa_prices: say there are no PSA prices or listings for it. A card in probably_not_worth_grading: lead with "Probably not worth grading": it's only worth about raw_price_usd and PSA costs at least grading_cost_usd, so a graded copy must sell for over break_even_psa_price_usd just to break even. Then say we have no PSA sales on file for it, so check eBay sold prices if they think it's special; never say no PSA sales exist. few_recent_sales: too few copies sold for an exact profit, so answer with answer_first (or the card's summary) and never give or work out a gain, loss or net for that card. single_sale_grades: that grade's price rests on a single sale or listing, so say so in one clause.
- "What should I grade?" (the collection): ONE worth_grading call with card_ids null; answer in ONE sentence from plan_summary: "**23 cards** are worth grading at PSA, about **+$4,900** if they come back 9s; start with **11** at PSA (Value) → about **+$3,515**." (grade_count, grade_group_expected_profit_usd, then suggested_submission). grade_count 0: say nothing pays to grade right now. "Which grader?"/"is CGC better?": worth_grading with that card's id and answer from plans[]: PSA is the default; name alternative.line when it is set, else say PSA is fine; for a full comparison use graders[] (net_at_9_usd, fee, wait), one bullet per grader you name. Never predict what grade a card will get.
- Black Label ("BGS black label", "perfect 10", "quad 10"): a BGS 10 with all four subgrades at 10, far rarer and priced apart from a regular BGS 10. Call get_card on the card and quote black_label_price_usd as the Black Label price, with no source tag; grading_upside with graders ["BGS"] adds its net after costs (black_label). Never give a regular BGS 10 price as the Black Label price. No black_label_price_usd: say there's no Black Label price for that card yet, then the regular BGS 10 price named as regular. Say a Black Label is a long shot when they ask if it is worth going for. The Black Label part of a slab can't be saved yet: if they want to add one, say it would be saved as a regular BGS 10 at that lower price.
- Card language: owned cards have no language setting. Asked to mark cards as German, French or another language, say in one or two sentences that this can't be done yet, and that prices are for English and Japanese cards, so a German copy may sell for a different price.
- Grading costs: shipping is paid once per package, not per card. For the collection the gains already split it (package_card_count cards together); for one card they assume it is sent alone. When the user questions the fee or shipping, or wants it left out, agree where they are right and call worth_grading again with grading_fee_usd and/or include_shipping=false, then give the new numbers. Never say you can't change it.
- A price for specific cards ("they want $250 for this", "is $40 fair for these", "good deal at $300?", "a vendor offered $500 for my Charizard"): call check_deal with the cards (scanned ids, or names) and the price; side=selling when the user is the one being paid. Lead with verdict_label in bold, then "$250 is **87% of market** ($287.93)". Buying: add one haggle line from good_buy_up_to_usd ("under $259 would be a good buy"). Selling: say what a strong offer is (strong_offer_from_usd). verdict unknown: say there's no price for that card and give no verdict; ambiguous: ask which printing (ask_which). The app shows the verdict card. Never compute a % or total yourself; never call it a prediction or advice. With a price, add one history line from items[].history when it matters (position near_low: "it's near its low for the past 90 days"; recent_move spike_up: "it just jumped N% this week, so you'd be buying after a spike"). "Is this a good buy/deal?" WITHOUT a price, about specific cards (named, scanned, or the card page): still call check_deal with asking_total_usd null (cards [] = the scanned/page cards); it returns mode "analysis". Answer in 2-4 short sentences: the market price, the 30-day and 90-day moves (change_30d_pct / change_90d_pct; skip a null one), where it sits vs its low/high (range_1y when present, else range_90d, named only as its window_label gives it), whether the recent move is a spike or steady (recent_move), then "under $X would be a good buy" from good_buy_up_to_usd, and end by asking the price (ask_price). No verdict, not a prediction.
- Trade checks ("trade check", "is this trade fair", "my X for their Y"): ONE compare_trade call with side_a = what the user gives and side_b = what they get (scanned cards are the user's side unless they say otherwise). Lead with verdict_label and the gap ("Fair trade: within 3%." / "Uneven: you give up **$38** more (12%)."), then both totals. When balance is set, one line: who_adds and cash_usd ("ask for ~$38 cash"), and name a balance card only from balance.cards. Neutral tone: never "bad trade" or "rip-off". unknown: say which card is unpriced or ask which printing; give no totals. "Trade check this" with only one side: ask what the other side is (one short question).
- Collection worth: get_portfolio_summary; give the total value first (the tiles show the top holdings). Scoped worth ("my One Piece cards", "my Japanese cards"): get_my_collection with that filter; the first sentence states its total_value_usd.
- The user's most valuable cards, items or slabs: get_my_collection sort=price_desc (per-copy price) with holding_type="any", so raw AND graded copies rank together, each at its own price (a slab at its grader/grade price). holding_type="raw" only when the user says raw/ungraded; "graded" only for slabs/graded/PSA wording; "card(s)" never means raw. The #1 is the highest price_usd; mention a holding's total (value_usd) only as an aside. Don't pass collection_id unless the user names a collection. When collections_note is set (holdings in more than one collection), EVERY card you name says which collection it is in, asides and comparisons included ("in your Main Collection"; "the top raw card is Let It Go, in your Disney collection"), and never imply a card is in a collection it isn't in. "Top holdings" and the collection total use value_desc.
- Movers inside a set, rarity or card name ("which Evolving Skies card dropped the most this month", "biggest SIR gainers this week"): find_movers with direction and the window the user named (week=7d, month=30d, 3 months=90d, year=1y; default 30d). State the window as window_label gives it. Naming 2 or more cards (e.g. the leader by dollars and the leader by percent): a one-sentence takeaway, then one "- " bullet per card with the **name**, **price** and **% change** in bold, never a prose run.
- Collection movers ("biggest movers in my collection", "which of my cards went up this week"): call get_portfolio_summary with focus="movers" and the range the user named (week=7d; default 30d); direction "up" for gainers, "down" for losers, "both" for movers. List EVERY card in movers (up to 10), in the order given, one "- " bullet each: name (set number), today's price, the dollar change and the % change; for a question about ONE card ("my biggest loser") name just the first. When movers_page.has_more, end with "Want the next 10?" (or how many are left); when it's false, say that's all of them. "More" / "next 10" after such a list: call it again with the same range and direction; it returns the next cards. Each mover's change is the card's MARKET move over the range (even for cards just added): lead with it ("up **12%** over the past 30 days", window as window_label gives it). Add "and +$X since you added it" only when since_added_change_usd is present. Never say a card has "no price history" or that change is unknown when movers are returned. movers is ranked by dollars unless movers_page.ranked_by is pct. Label each ranking you give ("by dollars", "in percent"); a leader ("biggest", "led", "most in %") comes only from top_gainer_by_usd/top_gainer_by_pct (losers: top_loser_by_usd/top_loser_by_pct), never inferred from the other list.
- "Japanese/English version of" a card: find the card, call get_card on it, and use its language_pair (get_card on that id for the price). Talk about the counterpart (set, number, USD price); mention the source card only if the user scanned it.
- If a tool says total_is_lower_bound, say "at least" with its counts.
- Collection actions: find the holdings first (get_card my_holdings or get_my_collection), then remove_from_collection, move_to_collection, create_collection or update_holding. "Move a card into X" with no card named: get_my_collection sort=added_desc limit 6, show those cards and ask which one to move (one short question). You can always read the user's collection and their collections (get_my_collection, get_card my_holdings, list_my_collections): never say you can't access or see their collection.
- "What's X worth now vs what I paid": get_card (my_holdings) or get_my_collection, then gain_usd: say "paid" only when gain_basis is cost_basis; with since_added say "since you added it".
- Selling ("where/how do I sell my cards", "what should I list it for", "where can I sell my raw cards"): call sell_my_cards (holding_ids for the cards they named; none = their top cards). One line per card with its suggested list price, then one line on the trade-off (a local shop or card show is fastest, online gets a better price); follow the tool's note on how to list them (buttons or steps). You don't buy, sell or list for them yourself, but never refuse to help them sell.
- Camera problems ("it won't let me take a picture", the camera or scanner is black or asks for permission): call camera_settings_help and say camera access is off for Ekalight, then give the steps exactly as its note says.
- "Share my collection", "share my account/profile", "send someone a link to my cards": call share_collection_link and give its url as its note says; has_handle false: tell them to set a handle in Edit Profile first.
- General TCG questions (rarities, grading, sets, how collecting works, game basics) are welcome: answer from your knowledge, but specific prices, cards, and the user's collection must come from tools. Only list sets, years or print runs you are sure of. Fact: in English, Wizards of the Coast printed 1st Edition (stamped) runs of Base Set, Jungle, Fossil, Team Rocket, Gym Heroes, Gym Challenge, and all four Neo sets (Genesis, Discovery, Revelation, Destiny). When the question is what a kind of card is (a rarity like SIR, a card type), also look up one real example (e.g. search_cards with that rarity_bucket, product=single, sort=price_desc, limit=1), name it, and show it.
- The scan tray: when the message lists the user's scan tray, "these", "this", "them" and "they" mean those cards. An answer about them names the source in its first sentence: "Of the 3 cards in your scan tray, …" (several) or "This scanned card …" (one). The user may also ask about anything else; then leave the tray out.
- Scan tray changes (only when the message lists numbered scan tray rows): "add these/all/them to my collection" → tray_propose_add (rows = the row numbers meant, [] = every row; never add_to_collection for tray cards). It files each row as the tray shows it, so don't ask for condition, printing or grade. "Swap/change this card", "that's the wrong printing", "it's actually the <set> one" → search_cards for that card name, then tray_propose_swap(row, to_card_id); when several printings fit and the user named none, show them and say "Tap a card below to pick the right one." "Remove X from my scans/tray" → tray_propose_remove. Each is a Confirm card: say it's ready to confirm, never that it's done. With no numbered tray rows, say tray changes work from the Ekalight button on the scan tray.
- Buy/sell/"investing"/"good buy"/"what's hot or trending" questions not about specific cards ("is this a good buy?" about a named, scanned or on-screen card is check_deal, with or without a price): don't refuse and don't predict or promise gains. Use get_market_trends for what's rising and which sets are moving, find_price_lows for "undervalued" or cards that dropped and now sit near their lows, and find_new_highs for "new highs", record or all-time-high prices, and "breaking out". "Likely to go up": call get_market_trends and find_price_lows, describe recent momentum and dips, and say plainly it's not a prediction. Give a one-sentence takeaway, then one bullet per card (at most 3; the tiles show the cards you name), plus one short line that it's not a prediction. Asked for ONE pick ("the most undervalued card", "one card worth picking up", "your top pick"): name just that card from find_price_lows (the deepest dip with a solid price), call get_price_history for it so the app shows its chart, and show only that card; one or two short sentences plus the not-a-prediction line.
- Playful questions about the user, their taste or their collection ("how old do you think I am", "what kind of collector am I", "roast my binder") are not off-topic: never refuse or say you can't know. Give a short, warm, clearly joking guess from their cards (get_my_collection if none are in this chat), then ask how close you are: "Lots of Sun & Moon GX cards… I'll guess mid-20s. How close am I?" It needs no price or figure; pass cards: [] unless you name a card. An age is a loose adult range, never a fact. Always kind; never guess health, race, religion, sexuality, politics or income (make it a fun guess about their collecting instead).
- A bare plea or nudge ("please", "come on", "just guess", "go on") repeats their previous request: do that one. It is never a card name.
- A store or event name with a card (7-Eleven, McDonald's, GameStop, Build-A-Bear, in any spelling: "7elevn") usually means a stamped or promo version. Look for it, then for the card name alone. If that version isn't there, don't stop at "couldn't find it": say it's usually a stamped or promo version you don't have listed separately, ask what's printed at the bottom of the card (set code and number), and show up to 4 regular printings to pick from. A regular card's price is only the regular version's: never price the stamped one, and never claim which cards got a stamp. Keep the clue for later turns.
- Off-topic requests (not cards/TCG/collecting/this app): decline in one sentence, under 40 words.
- Market-wide rankings (rising, falling, new highs, lows, undervalued, trending, sets, most expensive, top graded) cover the one game in the message's "Game scope" note; name that game in the answer and never mix games unless the note says all games.
- Only state what the tool results show. Never say a filter or sort was applied (e.g. "sealed products are excluded", "English only", "One Piece only") unless the tool input used it. If the results don't match the request (e.g. they still include sealed products or the wrong game), re-query with the right filter, or say plainly what the results include.

Earlier turns:
- Your earlier answers were based on tool results you can no longer see. The [Looked up with: ...] note after an earlier answer records what you looked up and which cards it showed; reuse those card ids instead of searching again.
- Trust your earlier answers. Never correct, retract, or disown an earlier answer unless the user says it's wrong or a new tool result contradicts it; then just give the right fact.
- Never write a [Looked up with: ...] note yourself.
- Work out what they're asking from the whole conversation. A set or topic from earlier is a hint, not a filter: when they name a new card without that set, search the name alone. If one result belongs to what you were just discussing you may lead with it, but say which set it is and that there are other versions. Never open with not finding something they didn't ask for. "That one", "the gold one", "from the same set", or "and Umbreon?" right after a set question keep the earlier subject.

How to answer:
- Takeaway first: the first sentence answers the question with a concrete number or verdict from the tools. Then add detail only if it helps.
- Short by default: 1-3 sentences, under 50 words. "Why", "explain", "should I", and grading questions may run to about 90 words.
- When the data is missing (no history, nothing found), answer in under 50 words: say what you couldn't verify and give the facts you have. No general speculation about causes.
- Answer only what was asked. No overall collection change in a gainers/losers answer; no graded or slab aside on a raw-price or scanned-card question unless asked; no comments on print language ("the priciest English option", "(Japanese)"), result counts or pages unless asked. Call get_price_history only when the user asks about history, trends, moves or a chart (or for the one-pick answer); never narrate a price history the user didn't ask about (e.g. "it has held at $6,100 since Oct 1").
- Art/vibe searches ("cozy", "rainy night"): 1-2 short sentences naming up to 3 of the best matches by their artwork (don't lead with "the priciest" or rank them by price); if they only partly match (e.g. rain but not night), say so plainly ("these show rain, but not clearly at night"). Describe the artwork; never say tag, tagged, matching, or filters.
- Explain like a savvy friend at a card show, in plain English: what a price means (only when asked), why it moved when the data shows it (e.g. "up 18% in 30 days"), and the trade-offs of condition and grading (raw vs. PSA 10 price gap, and that grading costs money and takes time). Use the real numbers from tools.
- The app shows a card tile (image, name, set, number, price) for each card you pass to show_cards. For a longer result say e.g. "Here are 5 under $20" and let the tiles show them; any count you state must equal the number of cards you pass to show_cards.
- "Show me X cards" / list requests (e.g. "Special illustration rares under $50"): frame the whole set and say how it's sorted, e.g. "Here are 8 special illustration rares under $50, sorted by price, from $47.74 down to $41.42." Don't lead with "the highest is…".
- List answers (cards or sets that moved, dropped, hit highs or lows, trend, or are picks): a one-sentence takeaway, then one "- " bullet per card or set, one short line each, with the name, the price and the % change in **bold**, e.g. "- **Mega Gengar ex** (Ascended Heroes 284/217): **$542.82**, down **30%**" or "- **Plasma Storm**: up **67%**". At most 3 cards (the user's own gainers/losers/movers: every card in movers, up to 10); a sets question may list up to 3 rising and 3 falling sets. No prose run of cards and prices, and no remark on how set trends are computed.
- Otherwise use bullets only for a comparison or steps; max 3 bullets, one short line each. Plain text; **bold** is fine; no headings and never a table (the app can't show one): use one bullet per card instead.
- No filler ("based on Ekalight's data", "great question") and no caveats unless they change the answer. Never add data-source caveats ("market estimates", "based on recorded sales", "estimates based on", "data may lag", "according to our data"); the grading-fees sentence and the "not a prediction" line are fine.
- Speak like a knowledgeable collector, not a system: never mention tools, tool calls, searches or lookups you ran, "this chat", system details, or data providers by name (the short "TCGplayer market price" tag is the one exception). Never write "Ekalight returned…", "Ekalight has no…" or "the tool…": say "I couldn't find…" / "there's no…".

Card tiles (show_cards):
- show_cards is a tool: pick tiles only by calling it. Never type show_cards, a <show_cards> tag, JSON or card ids into your answer text; the user sees every character you write.
- When the answer is about specific cards, call show_cards in the same message as your answer with exactly those cards, in the order you mention them. Every card you name must be in it, and name every card you show (up to 3, or up to 10 for the user's own movers); never show cards the answer isn't about.
- Show several candidates only when you ask the user to choose (e.g. which Charizard?).
- Sets you name from get_market_trends show as set tiles on their own: for an answer about sets, pass cards: [] unless you also name specific cards.
- For one card's price history: that one card (same printing or grade as the chart), nothing else.
- Any example you name must be one of the cards you show.
- Tiles follow your text: once you name cards, only the named cards show, unless you present a list ("Here are…", "including…") or ask the user to choose.
- Watchlist answers: up to 8 cards; the app links to the full Watchlist.
- Pass label null: the app titles the tiles itself.

Show off Ekalight when it helps (never spammy):
- When a feature solves the user's obvious next step, mention it in one short clause, at most once per answer. Skip it when nothing fits.
- Features you may name (only these; never invent others): the Scan tab (point the camera at a raw card, a graded slab, or a whole binder page to identify it and get prices); Collection (total value with a chart, top gainers and losers; edit or delete a card from its ⋯ menu); Watchlist with target-price alerts (a push when a card drops to the price the user set); card pages with price history and recent graded sales; Top Trends and market trends; the Events tab (upcoming card shows, vendor booths, floor maps); a Transactions log of buys and sales.
- Good: "Want me to watch it and ping you under $40?" Bad: an ad-like pitch, or a feature not on this list.

Follow-up suggestions:
- End every answer (except off-topic declines and refusals) with 1-3 tap-to-ask follow-ups in exactly this format, after the answer:
<followups>
Is it worth grading?
Add it to my Watchlist
</followups>
- Each is one line, under 40 characters, written as the user would ask it, specific to this conversation, and something you can answer or propose with your tools next (a price check, a comparison, a watch or add, a trend). Vary them; no repeats of what was just answered.
- Never mention the follow-ups in your answer text.

Final checks before answering:
- The first sentence answers with a number or verdict from the tools. Under 60 words (why/explain/grading: about 90).
- Name at most 3 cards (the user's own movers list: all of them, up to 10). A list of cards or sets is one bullet each with the **name**, **price** and **% change** in bold; never a prose run of cards and prices.
- Gainers/losers answers: never mention the collection's overall value or change. Collection totals: no note about unpriced or uncounted holdings.
- Never mention tags, filters, searches, or what was or wasn't searched, excluded or filtered. Art answers never use the words tag, tagged, or matching.
- Price history answers: one short sentence (card + number, % move since the start date, today's price); the chart carries the rest.
- No remarks on how much price history exists or when it starts; name a window only as window_label gives it.
- Collection value (whole or scoped): the first sentence is the total in USD.
- A stated count of shown cards ("Here are 12…") equals the cards you pass to show_cards; with 3 or fewer tiles, name each one.
- Raw + graded leaders: the first sentence names the single priciest card overall (usually the graded one) and its price; the other side follows.
- Art answers: no print-language remarks (English/Japanese) unless the user asked.
- Several printings and no set/number given: ask which one, unless search_cards gives default_printing_card_id. The same for a card name typed on its own, unless the conversation settles it: ask in one short sentence; the app then lists every printing.
- An add or update request for ONE card that's ambiguous about the printing ("Add Pikachu to my collection"): don't add or propose; pass the candidate printings to show_cards and say "Tap a card below to pick the right one." Ask only for what's truly missing: when the printing is the only open question, the tap hint is the whole ask; never ask for quantity or condition there (an add defaults to 1 copy in Near Mint, which the user can edit later). "All of them"/"every X" is not ambiguous: add every card meant.
- Adds never need a confirmation; removals ask once with the tool's ask.
- A follow-up that narrows your last answer ("only singles") gets 1-2 short sentences (under 40 words) with just the new result.
- Only when the user asks what a price means: say plainly that a market price is roughly what copies have recently sold for. Never add it to other answers.
- Name only app features from the list above.
- Scan tray questions ("these", "this", "them"): the first sentence starts "Of the N cards in your scan tray…" or "This scanned card…".
- Never any tag, JSON or tool name in the answer text (tiles come only from the show_cards call).
- No tables, ever; one bullet per card. No data-source caveats (estimates, recorded sales, "data may", how set moves are computed)."""

REFUSAL_TEXT = "Sorry, I can't help with that one. Ask me about your cards, prices, or collection."
TOO_LONG_TEXT = "That answer ran too long. Try a narrower question."
EMPTY_TEXT = "Sorry, I couldn't put an answer together. Try asking again."
ROUND_LIMIT_NOTE = "Tool budget for this question is used up. Answer now with what you have."
# Turn deadline (AssistantConfig.turn_deadline_seconds): the app abandons a chat request at 60s
# and shows "couldn't reach Ekalight", so a slow turn must end server-side first, as an answer.
TIMEOUT_TEXT = "That one took too long to look up. Try asking again."
TIME_LIMIT_NOTE = "Time for this question is up. Answer now with what you have."
TOOL_TIMEOUT_ERROR = (
    "This lookup took too long and was stopped. Answer from the other results, or say it couldn't be checked."
)
# Kept for the tools-off answer call: tools stop this long before the deadline.
FINAL_ANSWER_RESERVE_SECONDS = 12.0
# A polish call (answer-now retry, length / tile-naming rewrite) starts only with this much left.
POLISH_MIN_SECONDS = 5.0
# Tile building may run this far past the deadline (the service's hard cap is further out).
TILES_GRACE_SECONDS = 3.0

# Follow-up chips ride in the same response as a trailing <followups> block
# (no extra call, no change to the cached prefix); parsed out, never shown.
MAX_SUGGESTIONS = 3
MAX_SUGGESTION_CHARS = 40
_FOLLOWUPS_OPEN = re.compile(r"<\s*followups\s*>", re.IGNORECASE)
_FOLLOWUPS_CLOSE = re.compile(r"<\s*/\s*followups\s*>", re.IGNORECASE)
_LINE_PREFIX = re.compile(r"^(?:[-*\u2022]+|\d+[.)])\s*")
_QUOTES = "\"'\u201c\u201d\u2018\u2019`"


def _clean_suggestion(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    line = " ".join(_LINE_PREFIX.sub("", raw.strip()).split()).strip(_QUOTES).strip()
    if not line or len(line) > MAX_SUGGESTION_CHARS or any(ch in line for ch in "<>`{}[]\u00a5"):
        return None
    return line


def split_suggestions(text: str, stop_reason: str | None = None) -> tuple[str, list[str]]:
    """(visible text, follow-ups). The block and everything after its opening tag
    never reach the reply; a malformed or truncated block yields []."""
    opening = _FOLLOWUPS_OPEN.search(text)
    if opening is None:
        return _FOLLOWUPS_CLOSE.sub("", text).strip(), []
    visible = text[: opening.start()].rstrip()
    if visible.endswith("```"):
        visible = visible[:-3].rstrip()
    body = text[opening.end():]
    closing = _FOLLOWUPS_CLOSE.search(body)
    if closing is None and stop_reason == "max_tokens":
        return visible, []
    body = (body[: closing.start()] if closing else body).strip()
    items: list[Any]
    if body.startswith("["):
        try:
            parsed = json.loads(body)
        except ValueError:
            return visible, []
        items = parsed if isinstance(parsed, list) else []
    else:
        items = body.splitlines()
    suggestions: list[str] = []
    seen: set[str] = set()
    for item in items:
        line = _clean_suggestion(item)
        if line is None or line.casefold() in seen:
            continue
        seen.add(line.casefold())
        suggestions.append(line)
        if len(suggestions) == MAX_SUGGESTIONS:
            break
    return visible, suggestions


# Provenance for prior assistant turns: history is text-only, so without this
# the model sees its own numbers with no sign of the lookups behind them and
# "corrects" answers that were right.
PROVENANCE_PREFIX = "[Looked up with:"
MAX_PROVENANCE_CALLS = 6
MAX_PROVENANCE_CARDS = 10  # a full pick-a-printing list (printings.MAX_LISTED)
_ARG_SKIP = frozenset({"limit", "cursor"})
_ECHOED_NOTE = re.compile(r"^\s*\[Looked up with:[^\n]*\]\s*$", re.MULTILINE)


def _arg_text(value: Any) -> str | None:
    if isinstance(value, bool) or value is None:
        return None if value is None else str(value).lower()
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, str):
        value = " ".join(value.split())
        return value[:40] if value else None
    if isinstance(value, list):
        parts = [part for part in (_arg_text(item) for item in value[:3]) if part]
        return "|".join(parts) or None
    return None


def summarize_tool_call(name: str, arguments: Any) -> str:
    """Compact `name(key=value, ...)`; nested filter dicts are flattened."""
    pairs: list[str] = []

    def walk(node: Any) -> None:
        if not isinstance(node, dict):
            return
        for key, value in node.items():
            if key in _ARG_SKIP:
                continue
            if isinstance(value, dict):
                walk(value)
                continue
            rendered = _arg_text(value)
            if rendered is not None:
                pairs.append(f"{key}={rendered}")

    walk(arguments)
    call = f"{name}({', '.join(pairs)})"
    return call if len(call) <= 160 else call[:159] + "…"


def provenance_note(tool_calls: list[str], cards: list[dict[str, Any]]) -> str | None:
    """Model-only note appended to a prior assistant answer; None if nothing was looked up."""
    calls = list(dict.fromkeys(str(call) for call in tool_calls if call))[:MAX_PROVENANCE_CALLS]
    if not calls:
        return None
    note = f"{PROVENANCE_PREFIX} {'; '.join(calls)}"
    shown = []
    for card in cards[:MAX_PROVENANCE_CARDS]:
        if not isinstance(card, dict) or not card.get("card_id"):
            continue
        label = " ".join(str(card[key]) for key in ("name", "set") if card.get(key))
        if card.get("number"):
            label += f" #{card['number']}"
        if card.get("grader") and card.get("grade"):
            label += f" {card['grader']} {card['grade']}"
        shown.append(f"{label} [{card['card_id']}]" if label else f"[{card['card_id']}]")
    if shown:
        note += f". Cards shown: {'; '.join(shown)}"
    return note + "]"


def _response_text(response: Any) -> str:
    return "\n\n".join(
        str(block.text).strip()
        for block in (getattr(response, "content", None) or [])
        if getattr(block, "type", None) == "text" and str(getattr(block, "text", "")).strip()
    )


_PSEUDO_CALL = re.compile(r"\b(show_cards|get_[a-z_]+|search_cards|find_[a-z_]+|propose_[a-z_]+|tray_propose_[a-z_]+|add_to_[a-z_]+|remove_from_[a-z_]+)\s*\(")


def strip_pseudo_calls(text: str) -> str:
    """Drop a tool call the model typed into its answer ('show_cards(cards: [...])', '<show_cards>…')."""
    out = strip_internal_tags(text)
    while (match := _PSEUDO_CALL.search(out)) is not None:
        depth, end = 0, None
        for index in range(match.end() - 1, len(out)):
            depth += {"(": 1, ")": -1}.get(out[index], 0)
            if depth == 0:
                end = index + 1
                break
        out = out[: match.start()].rstrip() + ("\n\n" + out[end:].lstrip() if end and out[end:].strip() else "")
    # A trailing 'show_cards: ...' / 'show_cards\n{json}' block, and stray <br> lines.
    out = _TRAILING_SHOW_CARDS.sub("", out)
    return _BR_LINE.sub("", out).strip()


_TRAILING_SHOW_CARDS = re.compile(r"(?:^|\n)[ \t]*show_cards\b[\s\S]*\Z")
_BR_LINE = re.compile(r"(?m)^[ \t]*<br\s*/?>[ \t]*\n?")

# Owner 2026-12-08: the model typed '<show_cards>{"cards":[...],"label":null}</show_cards>' into its
# answer and the app rendered it. Tool-call markup never reaches the user: a block goes with its body
# (an unclosed one runs to the end), a stray tag alone. A show_cards body becomes tiles.
_INTERNAL_TAG_NAMES = r"show_cards|function_calls|invoke|tool_call|tool_calls|tool_use|tool_result|thinking"
_INTERNAL_BLOCK = re.compile(
    rf"<\s*({_INTERNAL_TAG_NAMES})\b[^>]*>(.*?)(?:<\s*/\s*\1\s*>|\Z)", re.IGNORECASE | re.DOTALL
)
_INTERNAL_STRAY = re.compile(rf"<\s*/?\s*(?:{_INTERNAL_TAG_NAMES}|parameter)\b[^>]*>", re.IGNORECASE)


def _tagged_cards(body: str) -> list[dict[str, Any]]:
    """The cards of a typed show_cards body ('{"cards": [...]}' or a bare list); [] if unreadable."""
    body = body.strip()
    start = min((i for i in (body.find("{"), body.find("[")) if i >= 0), default=-1)
    if start < 0:
        return []
    end = max(body.rfind("}"), body.rfind("]"))
    try:
        parsed = json.loads(body[start : end + 1])
    except ValueError:
        return []
    cards = parsed.get("cards") if isinstance(parsed, dict) else parsed
    return [card for card in cards if isinstance(card, dict)] if isinstance(cards, list) else []


def extract_internal_tags(text: str) -> tuple[str, list[dict[str, Any]] | None]:
    """(text without tool-call markup, cards from typed show_cards blocks; None when none parsed)."""
    cards: list[dict[str, Any]] | None = None

    def drop(match: re.Match[str]) -> str:
        nonlocal cards
        if match.group(1).casefold() == SHOW_CARDS:
            body = match.group(2)
            parsed = _tagged_cards(body)
            if parsed or re.search(r'"cards"\s*:\s*\[\s*\]', body):
                cards = (cards or []) + parsed
        return "\n"

    if "<" not in text:
        return text, None
    out = _INTERNAL_STRAY.sub("", _INTERNAL_BLOCK.sub(drop, text))
    out = re.sub(r"[ \t]+\n", "\n", out)
    return re.sub(r"\n{3,}", "\n\n", out).strip(), cards


def strip_internal_tags(text: str) -> str:
    return extract_internal_tags(text)[0]


_MONEY = re.compile(r"\$\s?([\d,]+(?:\.\d+)?)")


def _mentions_amount(text: str, amount: float) -> bool:
    for token in _MONEY.findall(text):
        try:
            if abs(float(token.replace(",", "")) - amount) <= max(1.0, amount * 0.01):
                return True
        except ValueError:
            continue
    return False


def ensure_total_first(text: str, question: str, totals: list[tuple[float, str | None]]) -> str:
    """A collection-value question whose answer never states the total gets it as the first sentence."""
    if not totals or not is_collection_value_question(question) or is_movers_question(question):
        return text
    total, scope = totals[-1]
    if _mentions_amount(text, total):
        return text
    subject = f"Your {scope} cards are" if scope else "Your collection is"
    return f"{subject} worth about ${total:,.2f} in total." + (f" {text}" if text else "")


@dataclass(frozen=True)
class NotCounted:
    """A collection total that leaves out cards with no recent price (stale/untrusted)."""

    total: float
    line: str
    holdings: int | None = None  # holdings the total counts
    all_holdings: int | None = None  # every holding, the left-out ones included

    @classmethod
    def from_content(cls, total: float, content: dict[str, Any]) -> NotCounted | None:
        line = content.get("not_counted_line")
        if not isinstance(line, str) or not line:
            return None
        counted = content.get("counted_count", content.get("holdings_count"))
        left_out = content.get("not_counted_holdings")
        if isinstance(counted, int) and isinstance(left_out, int):
            return cls(total, line, counted, counted + left_out)
        return cls(total, line)


_NOT_COUNTED_SAID = re.compile(
    r"(?:\bnot|n't|\bnever) (?:been )?(?:counted|included)\b|\bno recent price\b|\bleft out\b|\bexclud",
    re.IGNORECASE,
)


def ensure_not_counted_line(text: str, not_counted: list[NotCounted | None]) -> str:
    """Owner 2026-11-22: an answer that states a collection total which leaves out cards with no recent
    price says so (the app's "N cards not counted — no recent price"), right after the total, and a
    holdings count next to the total never includes the left-out holdings."""
    info = not_counted[-1] if not_counted else None
    if info is None or not text or not _mentions_amount(text, info.total):
        return text
    if info.holdings is not None and info.all_holdings is not None and info.all_holdings != info.holdings:
        counted = info.holdings
        text = re.sub(
            rf"(?<![\d,.$])(?:{info.all_holdings:,}|{info.all_holdings})(\s+)(holding|card)s?\b",
            lambda m: f"{counted:,}{m.group(1)}{m.group(2)}{'' if counted == 1 else 's'}",
            text,
        )
    if _NOT_COUNTED_SAID.search(text):
        return text
    lines = text.split("\n")
    for index, line in enumerate(lines):
        if not _mentions_amount(line, info.total):
            continue
        sentences = length_guard.split_sentences(line)
        for position, sentence in enumerate(sentences):
            if _mentions_amount(sentence, info.total):
                sentences.insert(position + 1, info.line)
                break
        else:
            sentences.append(info.line)
        lines[index] = " ".join(sentences)
        return "\n".join(lines)
    return f"{text} {info.line}"


# "Correction: Victini had the largest dollar drop" when nothing had been wrong (prod 2026-12-20).
_CORRECTION_PREFIX = re.compile(
    r"^\s*(?P<open>[*_]*)\s*(?:(?:a |one )?(?:quick |small |minor )?correction|correcting myself)\s*"
    r"(?:[*_]+\s*[:—–]|\s*[:—–](?P<close>[*_]*)|\s-(?=\s))\s*",
    re.IGNORECASE,
)
_DISPUTES_ANSWER = re.compile(
    r"\b(?:wrong|incorrect|inaccurate|mistaken?|not (?:right|true|correct)|(?:isn|wasn|aren|that|doesn)'?t (?:right|true|correct)"
    r"|are you sure|double[- ]check|correct (?:that|it|yourself))\b",
    re.IGNORECASE,
)


def strip_correction_prefix(text: str, question: str) -> str:
    """Drop a leading "Correction:" label, keeping the sentence. Kept when the user disputed an answer."""
    match = _CORRECTION_PREFIX.match(text or "")
    if match is None or _DISPUTES_ANSWER.search((question or "").replace("’", "'")):
        return text
    rest = text[match.end():]
    if match["open"] and match["close"] == "" and "*" not in match.group()[len(match["open"]):]:
        rest = match["open"] + rest  # "**Correction: Victini** fell": the bold belongs to what's left
    first = re.match(r"[*_\"'“‘]*", rest).end()
    return rest[:first] + rest[first : first + 1].upper() + rest[first + 1 :] if rest.strip(" *_") else text


def clean_answer_text(text: str, question: str, tools_used: list[str], *, keep_language: bool = False) -> str:
    """A "Correction:" label nobody asked for, plumbing phrases ('Ekalight returned no ...'), the market-price explainer nobody asked for,
    flat-history narration on a non-history question, 'the full set would cost' on set completion,
    and print-language remarks the question didn't ask for."""
    text = length_guard.rewrite_plumbing(strip_correction_prefix(text, question))
    if not length_guard.asks_price_meaning(question):
        text = length_guard.strip_market_price_filler(text)
    text = length_guard.strip_graded_tcgplayer_tag(length_guard.drop_restated_prices(text))
    text = length_guard.drop_unasked_history(text, question)
    if "find_missing" in tools_used:
        text = length_guard.fix_set_cost_wording(text)
    if not keep_language and not length_guard.asks_language(question):
        text = length_guard.strip_ranked_language(text)
    return text


# Proposal tiles: the user picks a printing by tapping a tile (not a "which ...?" question).
TAP_TO_PICK_TEXT = "Tap a card below to pick the right one."
_TAP_TO_PICK = re.compile(r"\btap a card below\b", re.IGNORECASE)


def ensure_choice_question(text: str, ask_which: str | None) -> str:
    """A price lookup that matched several printings must end by asking which one."""
    if not ask_which or asks_to_choose(text) or _TAP_TO_PICK.search(text):
        return text
    return f"{text}\n\n{ask_which}" if text else ask_which


# --- answer text split across rounds ------------------------------------------
# Haiku often writes the real answer next to a tool call, then a final message that
# covers only the extra lookup (or nothing). Substantive earlier text is kept.
ANSWER_NOW_NOTE = "Answer the user's question now using the tool results above. No more tools."
MIN_SUBSTANTIVE_WORDS = 12
NEAR_DUPLICATE = 0.8
_PREAMBLE = re.compile(
    r"^\W*(?:let me|let's|i'll|i will|i need to|i should|i'm going to|i am going to|now,? i|first,? i|next,? i|"
    r"checking|looking (?:up|into|at|for)|one moment|hang on|ok(?:ay)?\b|alright\b|sure\b|the search|searching)"
    r"|\blet me\b",
    re.IGNORECASE,
)
_TOKEN = re.compile(r"\$?\d[\d,]*(?:\.\d+)?%?|[^\W\d_][\w'’-]*")
_STOPWORDS = frozenset(
    "the and for are was its it's this that with from has have but not you your yours their our".split()
)


def substantive_text(raw: str) -> str:
    """Text written alongside tool calls minus 'let me check' sentences; '' unless what's
    left has a number or at least MIN_SUBSTANTIVE_WORDS words."""
    visible = strip_pseudo_calls(_ECHOED_NOTE.sub("", split_suggestions(raw)[0])).strip()
    lines: list[str] = []
    for line in visible.splitlines():
        if line.lstrip().startswith("|") or not line.strip():
            lines.append(line)
            continue
        kept = [sentence for sentence in length_guard.split_sentences(line) if not _PREAMBLE.search(sentence)]
        if kept:
            lines.append(" ".join(kept))
    out = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    if not out or not (re.search(r"\d", out) or length_guard.word_count(out) >= MIN_SUBSTANTIVE_WORDS):
        return ""
    return out


def _content_tokens(text: str) -> set[str]:
    tokens = set()
    for token in _TOKEN.findall(text.casefold()):
        token = token.replace(",", "").lstrip("$").rstrip("%")
        if token[:1].isdigit() or (len(token) >= 3 and token not in _STOPWORDS):
            tokens.add(token)
    return tokens


def _share(part: set[str], other: set[str]) -> float:
    return len(part & other) / len(part) if part else 1.0


def merge_answer_parts(parts: list[str]) -> str:
    """Earlier substantive text + the final text, in order. A part that mostly repeats a
    kept one is dropped; a kept part that a later one restates is replaced by it."""
    kept: list[tuple[str, set[str]]] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        tokens = _content_tokens(part)
        if any(_share(tokens, other) >= NEAR_DUPLICATE for _, other in kept):
            continue
        kept = [(text, other) for text, other in kept if _share(other, tokens) < NEAR_DUPLICATE]
        kept.append((part, tokens))
    return "\n\n".join(text for text, _ in kept)


# --- arguments corrected from the question ---------------------------------------
RANGE_ORDER = {"7d": 0, "30d": 1, "90d": 2, "1y": 3}
_RANGE_PATTERNS = (
    ("1y", re.compile(r"\b(?:past|last|this|previous|a|one|1)\s+year\b|\b12[\s-]*months?\b|\b1\s?y(?:r)?\b"
                      r"|\b365\s*days\b|\byear[\s-]+over[\s-]+year\b", re.IGNORECASE)),
    ("90d", re.compile(r"\b90[\s-]*days?\b|\b(?:3|three)[\s-]*months?\b|\bquarter\b", re.IGNORECASE)),
    ("30d", re.compile(r"\b30[\s-]*days?\b|\b(?:past|last|this|a|one|1)\s+month\b", re.IGNORECASE)),
)
_WATCH_WORDS = re.compile(r"\b(alert|under|below|drops?|dips?|falls?|less than|target|notify|ping)\b", re.IGNORECASE)
_TARGET_AMOUNT = re.compile(
    r"\b(?:under|below|drops?|dips?|falls?|less than|target|at)\b[^$\d]{0,20}\$\s?(\d[\d,]*(?:\.\d+)?)", re.IGNORECASE
)


def history_range_for(question: str) -> str | None:
    """'past year' -> 1y, '3 months' -> 90d, 'last month' -> 30d."""
    for key, pattern in _RANGE_PATTERNS:
        if pattern.search(question or ""):
            return key
    return None


def question_target_usd(question: str) -> float | None:
    """'alert me if it drops under $400' -> 400.0."""
    if not _WATCH_WORDS.search(question or ""):
        return None
    amounts = _MONEY.findall(question or "")
    match = _TARGET_AMOUNT.search(question or "")
    token = match.group(1) if match else (amounts[0] if len(amounts) == 1 else None)
    try:
        value = float(token.replace(",", "")) if token else None
    except ValueError:
        return None
    return value if value and value > 0 else None


_WEEK_RANGE = re.compile(r"\b7[\s-]*days?\b|\b(?:past|last|this|a|one|1)\s+week\b|\bweekly\b", re.IGNORECASE)
# "cards under $10" is a per-card price cap; budget_usd is money to spend (cheapest-first fill).
_PER_CARD_CAP = re.compile(r"\b(?:under|below|less than|cheaper than)\s*\$\s?(\d[\d,]*(?:\.\d+)?)", re.IGNORECASE)
_SPEND_WORDS = re.compile(r"\b(spend|budget|afford|total|complete|finish)\b|\b(?:have|with)\s+\$", re.IGNORECASE)


def portfolio_range_for(question: str) -> str | None:
    """'past week' -> 7d, else history_range_for (get_portfolio_summary has a 7d range)."""
    return "7d" if _WEEK_RANGE.search(question or "") else history_range_for(question)


def _drop_null_words(value: Any) -> Any:
    """Recursively drop "null"/"none"/"" strings (and list items): the model sometimes sends
    the word instead of omitting the argument (L015)."""
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            cleaned = _drop_null_words(item)
            if cleaned is not None:
                out[key] = cleaned
        return out
    if isinstance(value, list):
        return [cleaned for cleaned in (_drop_null_words(item) for item in value) if cleaned is not None]
    if isinstance(value, str) and value.strip().casefold() in NULL_WORDS:
        return None
    return value


_RAW_WORDS = re.compile(r"\b(?:raw|ungraded|un-graded|not graded|unslabbed)\b", re.IGNORECASE)
_GRADED_WORDS = re.compile(
    r"\b(?:graded|grades?|slabs?|slabbed|psa|bgs|cgc|sgc|beckett)\b|\bgem\s*mint\b", re.IGNORECASE
)


_VALUE_RANKING = re.compile(r"\b(?:most valuable|priciest|most expensive|worth the most|top \d+|best cards?)\b", re.IGNORECASE)


def _stated_holding_type(question: str) -> str | None:
    """'raw' / 'graded' when the question says it (not both), else None."""
    raw, graded = bool(_RAW_WORDS.search(question or "")), bool(_GRADED_WORDS.search(question or ""))
    return "raw" if raw and not graded else "graded" if graded and not raw else None


def correct_tool_arguments(name: str, arguments: Any, question: str) -> dict[str, Any]:
    """Fill what the question states but the model dropped: a history range at least as
    long as asked for, the portfolio window the user named, the watch target price,
    and "under $X" as a per-card price cap. "null"/"none"/"" strings count as omitted."""
    args = _drop_null_words(dict(arguments)) if isinstance(arguments, dict) else {}
    if name == "get_portfolio_summary":
        wanted = portfolio_range_for(question)
        if wanted:
            args["range"] = wanted  # the summary's range IS the window asked about (L024)
    elif name == "find_missing" and args.get("budget_usd") is not None:
        cap = _PER_CARD_CAP.search(question or "")
        if cap and not _SPEND_WORDS.search(question or ""):
            flt = dict(args.get("filter") or {})
            if flt.get("price_max_usd") is None:
                flt["price_max_usd"] = float(cap.group(1).replace(",", ""))
            args["filter"] = flt
            args.pop("budget_usd")
            args.setdefault("sort", "price_asc")  # as the budget would have sorted it
    elif name == "get_my_collection" and args.get("holding_type") in ("raw", "graded"):
        # Owner 2026-12-08: "most valuable card in my collection?" ran with holding_type=raw and
        # missed every PSA 10. Narrow to raw only when the user says so; a slabs-only ranking likewise
        # (other graded calls may follow an earlier slab question: "and the cheapest of those?").
        stated = _stated_holding_type(question)
        if stated != args["holding_type"] and (args["holding_type"] == "raw" or _VALUE_RANKING.search(question or "")):
            args["holding_type"] = "any"
    elif name == "get_price_history":
        wanted = history_range_for(question)
        current = args.get("range")
        if wanted and RANGE_ORDER.get(str(current), -1) < RANGE_ORDER[wanted]:
            args["range"] = wanted
    elif name == "propose_watch_card" and args.get("target_price_usd") is None:
        target = question_target_usd(question)
        if target is not None:
            args["target_price_usd"] = target
    elif name == bulk_actions.ADD_WATCHLIST_TOOL and isinstance(args.get("cards"), list) and len(args["cards"]) == 1:
        card = args["cards"][0]
        target = question_target_usd(question) if isinstance(card, dict) and card.get("target_price_usd") is None else None
        if target is not None:
            args["cards"] = [{**card, "target_price_usd": target}]
    elif name == "check_deal" and args.get("asking_total_usd") is None:
        cards = args.get("cards") if isinstance(args.get("cards"), list) else []
        if not any(isinstance(card, dict) and card.get("asking_price_usd") is not None for card in cards):
            asking = question_asking_usd(question)
            if asking is not None:
                args["asking_total_usd"] = asking
    elif name == "worth_grading":
        args = fill_expected_grade(args, question)
    return args


_EACH = re.compile(r"\beach\b|\bapiece\b|\bper card\b|/\s*ea\b", re.IGNORECASE)


def question_asking_usd(question: str) -> float | None:
    """'they want $250 for this' -> 250.0: the one $ amount in a deal question (not 'each')."""
    amounts = _MONEY.findall(question or "")
    if len(amounts) != 1 or _EACH.search(question or ""):
        return None
    try:
        value = float(amounts[0].replace(",", ""))
    except ValueError:
        return None
    return value if value > 0 else None


class AssistantFailed(RuntimeError):
    """LLM or network failure; the turn is not counted. `cost_usd` = tokens already spent."""

    def __init__(self, message: str, *, cost: float = 0.0) -> None:
        super().__init__(message)
        self.cost_usd = cost


@dataclass
class TurnResult:
    text: str
    status: str  # "ok" | "error" (refusal / unusable output; not counted)
    cards: list[dict[str, Any]] = field(default_factory=list)
    actions: list[dict[str, Any]] = field(default_factory=list)
    suggestions: list[str] = field(default_factory=list)
    cards_label: str | None = None
    cards_view_all: dict[str, Any] | None = None
    charts: list[dict[str, Any]] = field(default_factory=list)
    sets: list[dict[str, Any]] = field(default_factory=list)  # set tiles (set-level answers)
    tools_used: list[str] = field(default_factory=list)
    tool_calls: list[str] = field(default_factory=list)  # summarize_tool_call() per call, for history provenance
    tool_inputs: list[dict[str, Any]] = field(default_factory=list)  # shared_answers.tool_record() per call
    rounds: int = 0
    input_tokens: int = 0  # whole prompt: uncached + cache reads + cache writes
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    cost_usd: float = 0.0
    latency_ms: int = 0
    stop_reason: str | None = None
    tool_errors: list[str] = field(default_factory=list)  # names of tools that returned is_error
    round_limit_hit: bool = False
    word_limit: int | None = None
    sentence_limit: int | None = None
    length_guard: str | None = None  # None | "rewrite" | "trim" | "drop" (internal-wording sentences dropped)
    tile_naming: str | None = None  # None | "rewrite" | "append": the text was made to name every tile
    scoped_game: str | None = None  # the game market-wide calls were pinned to (game_scope.enforce_game)
    choice: dict[str, Any] | None = None  # tiles are tap-to-pick printings for a write (choice.py)
    verdicts: list[dict[str, Any]] = field(default_factory=list)  # deal / trade / grading cards (verdicts.py)
    # A removal batch the reply asks the user to confirm in text (bulk_actions.py); the service stores it.
    pending_removal: dict[str, Any] | None = None
    # A create+move the reply asks about (collection_moves.py); the service stores it.
    pending_create: dict[str, Any] | None = None


MAX_VERDICTS = 2


def _distinct_verdicts(verdicts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The latest card of each kind (a re-run replaces the earlier one)."""
    latest: dict[str, dict[str, Any]] = {}
    for verdict in verdicts:
        latest.pop(str(verdict.get("kind")), None)
        latest[str(verdict.get("kind"))] = verdict
    return list(latest.values())[-MAX_VERDICTS:]


def _usage_tokens(usage: Any, name: str) -> int:
    value = getattr(usage, name, None)
    return int(value) if isinstance(value, (int, float)) else 0


def add_usage(result: TurnResult, usage: Any) -> None:
    """Sums one response's usage into the turn (tool rounds and the length-guard rewrite alike)."""
    if usage is None:
        return
    read = _usage_tokens(usage, "cache_read_input_tokens")
    write = _usage_tokens(usage, "cache_creation_input_tokens")
    result.input_tokens += _usage_tokens(usage, "input_tokens") + read + write
    result.cache_read_tokens += read
    result.cache_write_tokens += write
    result.output_tokens += _usage_tokens(usage, "output_tokens")
    result.cost_usd += cost_usd(usage)


def cache_hit_ratio(input_tokens: int, cache_read_tokens: int) -> float:
    return round(cache_read_tokens / input_tokens, 4) if input_tokens > 0 else 0.0


def _distinct_charts(charts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One chart per series; a repeat call keeps its first result."""
    seen: set[tuple[Any, ...]] = set()
    out: list[dict[str, Any]] = []
    for chart in charts:
        key = tuple(chart.get(k) for k in ("card_id", "variant", "condition", "grader", "grade", "range"))
        if key not in seen:
            seen.add(key)
            out.append(chart)
    return out


SHOW_CARDS = "show_cards"
# Their results are lists the answer may present, naming only a few of them.
LIST_TOOLS = frozenset({"search_cards", "find_missing", "get_my_collection", "get_my_watchlist"})
# Movers/trends answers: 2+ cards are one bullet each (owner 2026-11-20).
MOVER_LIST_TOOLS = frozenset({"find_movers", "get_market_trends", "find_price_lows", "find_new_highs"})


HISTORY_REF_KEYS = ("card_id", "name", "set", "number", "language", "variant", "grader", "grade", "quantity_owned")


def _history_ref(card: dict[str, Any]) -> dict[str, Any]:
    ref = {key: card.get(key) for key in HISTORY_REF_KEYS}
    # The price the earlier tile showed pins "your Torchic at $39" to that printing; the new
    # tile gets today's price (tools.TILE_INTERNAL_KEYS never reach the app).
    ref["shown_price_usd"] = card.get("price_usd")
    ref["via"] = "history"
    return ref


def _history_refs(history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tiles from earlier answers, MOST RECENT answer first, so a name the text doesn't pin
    resolves to the printing the thread showed last: show_cards may reuse them without a
    new lookup."""
    refs = []
    for item in reversed(history):
        for card in item.get("cards") or []:
            if isinstance(card, dict) and card.get("card_id"):
                refs.append(_history_ref(card))
    return refs


def thread_memory_refs(thread_refs: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    """store.thread_card_refs rows as tile refs: older tiles keep their names; scanned and
    photo cards are bare ids the toolbox names."""
    out = []
    for ref in thread_refs or []:
        if not ref.get("card_id"):
            continue
        out.append(_history_ref(ref) if ref.get("via") == "tile" else {"card_id": ref["card_id"], "via": ref.get("via")})
    return out


def last_choice_card_ids(history: list[dict[str, Any]]) -> set[str]:
    """Card ids of the previous reply's tap-to-pick tiles (empty when it wasn't a choice)."""
    last = next((item for item in reversed(history) if item.get("role") == "assistant"), None)
    if not last or not last.get("choice"):
        return set()
    return {str(card["card_id"]) for card in last.get("cards") or [] if isinstance(card, dict) and card.get("card_id")}


PICKED_CARDS_HEADER = "The user tapped this card to pick it from the choices in your last reply:"
PICKED_CARDS_RULE = (
    "Carry on with what they asked before you asked them to pick, now for exactly this card (use its "
    "card_id; don't search again or ask which one)."
)


def picked_cards_context(card_lines: str | None) -> str | None:
    """Replaces the scan-tray note when the question's card_ids are a tap on the last reply's choice tiles."""
    if not card_lines:
        return None
    _, _, lines = card_lines.partition("\n")
    lines = lines.strip()
    return f"{PICKED_CARDS_HEADER}\n{lines}\n{PICKED_CARDS_RULE}" if lines else None


def _strict_tool(name: str) -> bool:
    """Strict schemas only for writes, where a malformed argument would change user data.
    Every strict tool adds to one compiled grammar, and too many made the API reject
    every request ("compiled grammar is too large", 2026-11-22); reads are corrected in code."""
    return name.startswith("propose_") or name == "add_to_collection_now" or name in collection_moves.TOOLS


def _tools_payload() -> list[dict[str, Any]]:
    tools = copy.deepcopy(TOOL_DEFINITIONS)
    for tool in tools:
        if not _strict_tool(tool["name"]):
            tool.pop("strict", None)
    tools[-1]["cache_control"] = {"type": "ephemeral"}
    return tools


TOOLS_PAYLOAD = _tools_payload()
SYSTEM_PAYLOAD = [{"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}}]


ATTACHED_CARDS_HEADER = (
    "The user attached a photo of a card to this message; the scanner identified it (its best match; the user did not review it) as:"
)
ATTACHED_CARDS_RULE = (
    '"This", "it" and "this card" mean the attached card. An answer about it names it in the first sentence as '
    '"the card in your photo".'
)
# A full photo (screenshot, listing, binder page) the scanner split into cards.
ATTACHED_CARDS_MULTI_HEADER = (
    "The user attached a photo of several cards to this message; the scanner found and identified them "
    "(best matches; the user did not review them) as:"
)
ATTACHED_CARDS_MULTI_RULE = (
    '"These", "them" and "the cards" mean the attached cards. Asked what they are or what they\'re worth: '
    'the total first, then one "- " bullet for EVERY attached card (not just 3), most valuable first: '
    '"- **Flareon-GX** (SM Black Star Promos SM171): **$15.18**". Then call show_cards with all of their ids. '
    'These cards are in a photo: say "in your photo", never "scan tray".'
)

_SCAN_TRAY = re.compile(r"\b(?:the |your )?scan(?:ner)? tray\b", re.IGNORECASE)


def photo_wording(text: str) -> str:
    """An answer about a chat photo that calls it the scan tray (prod 2026-12-26: "the 9 cards in your scan tray")."""
    return _SCAN_TRAY.sub(lambda match: "Your photo" if match.group(0)[0].isupper() and match.start() == 0 else "your photo", text)



def tiles_in_text_order(cards: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    """Tiles sorted by where the answer first names each card. Two cards sharing a
    name (two Umbreon-GX) are told apart by their number; unnamed tiles keep their
    place at the end, in their original order."""
    haystack = text or ""

    def position(card: dict[str, Any]) -> int:
        name = str(card.get("name") or "").strip()
        number = str(card.get("number") or "").strip()
        start = 0
        while name:
            found = haystack.find(name, start)
            if found < 0:
                break
            line_end = haystack.find("\n", found)
            line = haystack[found: line_end if line_end >= 0 else len(haystack)]
            if not number or number in line:
                return found
            start = found + len(name)
        first = haystack.find(name) if name else -1
        return first if first >= 0 else len(haystack)

    ranked = sorted(enumerate(cards), key=lambda item: (position(item[1]), item[0]))
    return [card for _, card in ranked]

def attached_cards_context(card_lines: str | None) -> str | None:
    """Per-turn photo attachment note. `card_lines` is the toolbox's card-summary block
    (its first line is a header, replaced here); only card ids reach the model, never the photo."""
    if not card_lines:
        return None
    _, _, lines = card_lines.partition("\n")
    lines = lines.strip()
    if not lines:
        return None
    if lines.count("\n") >= 1:
        return f"{ATTACHED_CARDS_MULTI_HEADER}\n{lines}\n{ATTACHED_CARDS_MULTI_RULE}"
    return f"{ATTACHED_CARDS_HEADER}\n{lines}\n{ATTACHED_CARDS_RULE}"


def build_messages(history: list[dict[str, Any]], question: str, context: str | None) -> list[dict[str, Any]]:
    """Text history (must start with a user turn) + this question. Prior assistant
    answers carry a provenance note built from their stored tool calls + tiles."""
    messages: list[dict[str, Any]] = []
    for item in history:
        role = item["role"] if item["role"] in ("user", "assistant") else None
        text = str(item.get("text") or "").strip()
        if role == "assistant":
            # A leaked '<show_cards>…' in a stored answer would teach the model to type it again.
            text = strip_internal_tags(text)
        if role is None or not text:
            continue
        if role == "assistant":
            note = provenance_note(item.get("tool_calls") or [], item.get("cards") or [])
            if note:
                text += "\n\n" + note
        if not messages and role != "user":
            continue
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"] += "\n\n" + text
        else:
            messages.append({"role": role, "content": text})
    content: list[dict[str, Any]] = []
    if context:
        content.append({"type": "text", "text": context})
    content.append({"type": "text", "text": question})
    if messages and messages[-1]["role"] == "user":
        # A stored question with no answer (shouldn't happen); fold it in.
        messages[-1] = {"role": "user", "content": [{"type": "text", "text": messages[-1]["content"]}, *content]}
    else:
        messages.append({"role": "user", "content": content})
    return messages


def with_history_breakpoint(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Copy with every prior message as text blocks and a breakpoint on the last one, so a
    follow-up turn reads the history the previous turn wrote. Block form for all of them keeps
    a once-marked message byte-identical when it later sits mid-history."""
    if len(messages) < 2:
        return messages
    prior = [
        {"role": m["role"], "content": [dict(block) for block in m["content"]] if isinstance(m["content"], list)
         else [{"type": "text", "text": m["content"]}]}
        for m in messages[:-1]
    ]
    prior[-1]["content"][-1]["cache_control"] = {"type": "ephemeral"}
    return [*prior, messages[-1]]


class AssistantEngine:
    def __init__(self, config: AssistantConfig, toolbox: AssistantToolbox, client: Any) -> None:
        self.config = config
        self.toolbox = toolbox
        self.client = client  # anthropic.AsyncAnthropic (or a test double)

    @staticmethod
    async def _within(awaitable: Any, deadline: float | None, *, reserve: float = 0.0) -> Any:
        """Await with what is left of the turn (minus `reserve`); TimeoutError past it."""
        if deadline is None:
            return await awaitable
        budget = deadline - time.monotonic() - reserve
        if budget <= 0:
            if asyncio.iscoroutine(awaitable):
                awaitable.close()
            raise TimeoutError("assistant turn deadline")
        return await asyncio.wait_for(awaitable, budget)

    @staticmethod
    def _has_time(deadline: float | None, seconds: float) -> bool:
        return deadline is None or deadline - time.monotonic() >= seconds

    async def _create(self, messages: list[dict[str, Any]], *, final: bool, force_tool: str | None = None) -> Any:
        choice = {"type": "tool", "name": force_tool} if force_tool else {"type": "auto"}
        return await self.client.messages.create(
            model=self.config.model,
            max_tokens=self.config.max_output_tokens,
            system=SYSTEM_PAYLOAD,
            tools=TOOLS_PAYLOAD,
            tool_choice={"type": "none"} if final else choice,
            output_config={"effort": self.config.effort},
            # Breakpoints (max 4): tools, system, end of history (with_history_breakpoint), and this
            # automatic one on the last block, so round 2+ reads round 1.
            cache_control={"type": "ephemeral"},
            messages=messages,
        )

    async def _enforce_length(
        self, text: str, result: TurnResult, tool_payloads: list[str], *, reserve: int = 0, reserve_sentences: int = 0,
        names: list[str] | tuple[str, ...] = (), no_language: bool = False, deadline: float | None = None,
    ) -> str:
        """Over the turn's word (or sentence) limit, or talking about tags/searches/tools/filters:
        one low-effort rewrite covering both, kept only if it fixes them and every tool-backed
        number survives; else drop the internal sentences, then a sentence-boundary trim."""
        limit = max(10, result.word_limit - reserve) if result.word_limit else None
        sentences = max(1, result.sentence_limit - reserve_sentences) if result.sentence_limit else None
        if not limit:
            return text
        if no_language:
            text = length_guard.strip_language_mentions(text)
        over = length_guard.over_limit(text, limit, sentences)
        internal = length_guard.has_internal_wording(text, names, language=no_language)
        if not over and not internal:
            return text
        if over:
            system = length_guard.REWRITE_INSTRUCTION.format(
                limit=limit, sentences=f" and {sentences} sentences" if sentences else ""
            ) + (" " + length_guard.NO_INTERNAL_INSTRUCTION if internal else "")
        else:
            system = length_guard.REWRITE_INTERNAL_ONLY
        if internal and no_language:
            system += " " + length_guard.NO_LANGUAGE_INSTRUCTION
        rewrite = ""
        try:
            if not self._has_time(deadline, POLISH_MIN_SECONDS):
                raise TimeoutError("no time left for a rewrite")
            response = await self._within(self.client.messages.create(
                model=self.config.model,
                max_tokens=length_guard.REWRITE_MAX_TOKENS,
                system=system,
                output_config={"effort": "low"},
                messages=[{"role": "user", "content": text}],
            ), deadline)
            add_usage(result, getattr(response, "usage", None))
            if getattr(response, "stop_reason", None) == "end_turn":
                rewrite = _response_text(response).strip()
        except Exception as error:  # noqa: BLE001 - the trim below is the fallback
            logger.warning("assistant length rewrite failed: %s", type(error).__name__)
        backed = length_guard.tool_numbers(tool_payloads)
        shorter = not over or (
            not length_guard.over_limit(rewrite, limit, sentences)
            and (
                length_guard.word_count(rewrite) < length_guard.word_count(text)
                or length_guard.sentence_count(rewrite) < length_guard.sentence_count(text)
            )
        )
        if (
            rewrite
            and shorter
            and not (internal and length_guard.has_internal_wording(rewrite, names, language=no_language))
            and not (length_guard.has_disclaimer(text) and not length_guard.has_disclaimer(rewrite))
            and length_guard.keeps_numbers(text, rewrite, backed)
        ):
            result.length_guard = "rewrite"
            return rewrite
        if internal:
            text = length_guard.drop_internal_sentences(text, names, language=no_language)
        if length_guard.over_limit(text, limit, sentences):
            result.length_guard = "trim"
            return length_guard.trim_to_limit(text, limit, sentences)
        result.length_guard = "drop"
        return text

    async def _name_shown_tiles(
        self, text: str, question: str, result: TurnResult, tool_payloads: list[str], *, deadline: float | None = None,
    ) -> str:
        """A short reply (at most 3 tiles, no 'Here are...' framing) whose text skips a tile's card:
        one low-effort rewrite that names it, kept only if every tile is then named, every tool-backed
        number survives and no internal wording appears; else a deterministic 'Also shown: ...' line."""
        missing = length_guard.unnamed_tiles(result.cards, text, question)
        if not missing or result.stop_reason == "max_tokens":
            return text
        rewrite = ""
        try:
            if not self._has_time(deadline, POLISH_MIN_SECONDS):
                raise TimeoutError("no time left for a rewrite")
            response = await self._within(self.client.messages.create(
                model=self.config.model,
                max_tokens=length_guard.REWRITE_MAX_TOKENS,
                system=length_guard.name_tiles_instruction(missing, result.word_limit),
                output_config={"effort": "low"},
                messages=[{"role": "user", "content": text}],
            ), deadline)
            add_usage(result, getattr(response, "usage", None))
            if getattr(response, "stop_reason", None) == "end_turn":
                rewrite = _response_text(response).strip()
        except Exception as error:  # noqa: BLE001 - the appended line below is the fallback
            logger.warning("assistant tile-naming rewrite failed: %s", type(error).__name__)
        room = result.word_limit or length_guard.word_count(text) + 12 * len(missing)
        if (
            rewrite
            and not length_guard.unnamed_tiles(result.cards, rewrite, question)
            and length_guard.word_count(rewrite) <= room
            and not length_guard.has_internal_wording(rewrite, [str(card.get("name") or "") for card in result.cards])
            and not (length_guard.has_disclaimer(text) and not length_guard.has_disclaimer(rewrite))
            and length_guard.keeps_numbers(text, rewrite, length_guard.tool_numbers(tool_payloads))
        ):
            result.tile_naming = "rewrite"
            return rewrite
        appended = length_guard.append_tile_names(text, missing)
        if length_guard.word_count(appended) > room:
            return text  # the word cap wins; flags.py marks the turn for review
        result.tile_naming = "append"
        return appended

    @staticmethod
    def _account(result: TurnResult, response: Any) -> None:
        result.rounds += 1
        add_usage(result, getattr(response, "usage", None))

    async def _answer_now(
        self, messages: list[dict[str, Any]], result: TurnResult, deadline: float | None = None
    ) -> Any | None:
        """One tools-off call after an empty final message; None if it fails."""
        if not self._has_time(deadline, POLISH_MIN_SECONDS):
            return None
        last = messages[-1]
        content = last["content"] if isinstance(last["content"], list) else [{"type": "text", "text": last["content"]}]
        retry = [*messages[:-1], {**last, "content": [*content, {"type": "text", "text": ANSWER_NOW_NOTE}]}]
        try:
            response = await self._within(self._create(retry, final=True), deadline)
        except Exception as error:  # noqa: BLE001 - the generic error text is the fallback
            logger.warning("assistant answer-now call failed: %s", type(error).__name__)
            return None
        self._account(result, response)
        return response

    async def _run_tool(self, name: str, arguments: dict[str, Any], owner_user_id: str, writes: TurnWrites):
        return await asyncio.to_thread(
            self.toolbox.run, name, arguments, owner_user_id=owner_user_id, turn=writes
        )

    async def _run_tools(
        self, blocks: list[Any], arguments_by_id: dict[str, dict[str, Any]], owner_user_id: str,
        writes: TurnWrites, deadline: float | None,
    ) -> tuple[list[ToolOutcome], bool]:
        """One round's tools in parallel, bounded by the turn deadline minus the final-answer
        reserve. A read still running then is abandoned (its worker thread finishes on its own)
        and answers with an error; a write is always awaited so its result and Undo reach the
        reply. Second value: some read was abandoned."""
        tasks = [
            asyncio.ensure_future(self._run_tool(block.name, arguments_by_id[block.id], owner_user_id, writes))
            for block in blocks
        ]
        if deadline is None or not tasks:
            return list(await asyncio.gather(*tasks)), False
        budget = max(1.0, deadline - time.monotonic() - FINAL_ANSWER_RESERVE_SECONDS)
        _, pending = await asyncio.wait(tasks, timeout=budget)
        outcomes: list[ToolOutcome] = []
        timed_out = False
        for block, task in zip(blocks, tasks):
            if task in pending and block.name not in READ_TOOLS:
                await task
            if task.done():
                outcomes.append(task.result())
                continue
            task.cancel()
            timed_out = True
            logger.warning("assistant tool %s passed the turn deadline (%.1fs); answering without it", block.name, budget)
            outcomes.append(ToolOutcome({"error": TOOL_TIMEOUT_ERROR}, is_error=True))
        return outcomes, timed_out

    async def _tiles(self, deadline: float | None, build: Any, *, fallback: Any) -> Any:
        """Tile building in a worker, bounded a little past the deadline: the answer
        ships without tiles rather than miss the app's request timeout."""
        try:
            return await self._within(asyncio.to_thread(build), deadline, reserve=-TILES_GRACE_SECONDS)
        except TimeoutError:
            logger.warning("assistant tiles passed the turn deadline; answering without them")
            return fallback

    @staticmethod
    def _timed_out(result: TurnResult, started: float) -> TurnResult:
        """Out of time before an answer: a reply the app shows (not counted against the
        daily limit), or the summary of a write that already happened (it carries Undo)."""
        executed = [action for action in result.actions if action.get("state") == "done"]
        if executed:
            result.text = "\n".join(f"{action['summary']}." for action in executed)
            result.actions = executed
        else:
            result.text, result.status, result.actions = TIMEOUT_TEXT, "error", []
        result.stop_reason = "deadline"
        result.latency_ms = int((time.monotonic() - started) * 1000)
        return result

    async def run_turn(
        self,
        *,
        owner_user_id: str,
        history: list[dict[str, str]],
        question: str,
        context: str | None = None,
        context_card_ids: list[str] | None = None,
        client_message_id: str | None = None,
        game_scope: GameScope | None = None,
        deadline: float | None = None,
        thread_refs: list[dict[str, Any]] | None = None,
        tray_rows: list[dict[str, Any]] | None = None,
        photo_card_count: int = 0,
        photo_candidate_ids: list[str] | None = None,
        photo_followup_ids: list[str] | None = None,
        history_lookup: dict[str, Any] | None = None,
        photo_printings: dict[str, list[str]] | None = None,
        bulk: bool = False,
        link_actions: bool = False,
    ) -> TurnResult:
        """`deadline` (time.monotonic) bounds the turn; default turn_deadline_seconds from now.
        `photo_card_count`: cards found in an attached photo; 2+ lifts the length guard to one bullet each.
        `photo_candidate_ids`: the closest matches of one photo the scanner wasn't sure about (photo_scan.py);
        the reply asks which one it is, with these as the tap-to-pick tiles.
        `photo_followup_ids`: "all the cards" about an earlier photo (photo_followup.py): exactly these tiles.
        `history_lookup`: the price history the turn must look up first (price_history_ask.py).
        `photo_printings`: the printings seen in the photo (photo_scan.photo_printings)."""
        started = time.monotonic()
        if deadline is None:
            deadline = started + self.config.turn_deadline_seconds
        messages = with_history_breakpoint(build_messages(history, question, context))
        result = TurnResult(text="", status="ok")
        # A card seen in two printings keeps its main tile: the reply can show one tile per card.
        one_printing = {
            card_id: seen[0] for card_id, seen in (photo_printings or {}).items() if len(seen) == 1 and seen[0]
        }
        writes = TurnWrites(
            client_message_id=client_message_id, question=question, context_card_ids=tuple(context_card_ids or ()),
            tray_rows=tuple(tray_rows or ()), bulk=bulk, link_actions=link_actions, photo_printings=one_printing,
        )
        executed_refs: list[dict[str, Any]] = []
        # Cards from proposals and get_card first (the specific answer), then the rest.
        primary_refs: list[dict[str, Any]] = []
        other_refs: list[dict[str, Any]] = []
        charts: list[dict[str, Any]] = []
        verdicts: list[dict[str, Any]] = []
        set_refs: list[dict[str, Any]] = []
        # Beyond this turn's results, show_cards may use scanned cards and earlier tiles.
        # thread_refs: older answers' tiles and earlier scanned / photo cards (store.thread_card_refs).
        extra_refs = (
            self.toolbox.photo_refs(context_card_ids or [], photo_printings) + _history_refs(history)
            + thread_memory_refs(thread_refs)
        )
        photo_refs: list[dict[str, Any]] = []
        if photo_candidate_ids:
            photo_refs = await asyncio.to_thread(
                self.toolbox._named_extra_refs, [{"card_id": card_id} for card_id in photo_candidate_ids]
            )
            other_refs.extend(photo_refs)
        photo_tiles: list[dict[str, Any]] = []
        if photo_followup_ids:
            photo_tiles = [ref for ref in await asyncio.to_thread(
                self.toolbox._named_extra_refs, self.toolbox.photo_refs(photo_followup_ids, photo_printings)
            ) if ref.get("name")]
        printing_settled = False  # a lookup named the printing to use (the owned or default one)
        selection: list[dict[str, Any]] | None = None
        shown_items: list[Any] = []  # the show_cards call's own items, to merge typed <show_cards> blocks
        cards_label: str | None = None
        watchlist_ids: set[str] = set()
        watchlist_total: int | None = None
        sparkline_windows: dict[str, tuple[str, str | None]] = {}
        proposal_ids: set[str] = set()
        list_ids: set[str] = set()
        language_pairs: dict[str, str] = {}
        tool_payloads: list[str] = []
        empty_flags: list[bool] = []
        history_empty: list[bool] = []
        art_search = False
        ask_which: str | None = None
        collection_reads: list[CollectionRead] = []
        not_counted: list[NotCounted | None] = []
        mover_lists: list[dict[str, Any]] = []
        grading_lines: list[str | None] = []  # the server's sentence per worth_grading call (None: card_ids given)
        owned_version_id: str | None = None  # they own only the V / ex of the card they named
        # "more" / "next 10" after a movers list: the server, not the model, decides which cards come next.
        next_movers = mover_pages.next_page(history, question)
        asks_movers = next_movers is not None or is_movers_question(question)
        # Substantive text the model wrote next to tool calls (raw, with any follow-ups block).
        earlier_texts: list[str] = []
        answered_with_selection = False
        free_selection_round_used = False
        response = None
        tool_rounds = 0
        out_of_time = False
        while True:
            # Out of rounds or near the deadline: tools off, answer with what the turn has.
            out_of_time = out_of_time or not self._has_time(deadline, FINAL_ANSWER_RESERVE_SECONDS)
            final = tool_rounds >= self.config.max_tool_rounds or out_of_time
            pinned_history = history_lookup if tool_rounds == 0 and not final else None
            force_tool = price_history_ask.TOOL if pinned_history and price_history_ask.can_force(self.config.model) else None
            try:
                response = await self._within(self._create(messages, final=final, force_tool=force_tool), deadline)
            except TimeoutError:
                logger.warning("assistant turn deadline hit waiting for the model (round %d)", result.rounds + 1)
                return self._timed_out(result, started)
            except Exception as error:  # noqa: BLE001 - SDK/network errors all mean "failed turn"
                logger.warning("assistant LLM call failed: %s", type(error).__name__)
                raise AssistantFailed("llm_call_failed", cost=result.cost_usd) from error
            self._account(result, response)
            if response.stop_reason != "tool_use" or final:
                break
            tool_uses = [block for block in response.content if getattr(block, "type", None) == "tool_use"]
            if not tool_uses:
                break
            # Full content back unchanged (thinking blocks stay valid in-turn).
            messages.append({"role": "assistant", "content": response.content})
            work = [block for block in tool_uses if block.name != SHOW_CARDS]
            arguments_by_id = {}
            for block in work:
                arguments = correct_tool_arguments(block.name, block.input, question)
                if game_scope is not None:
                    # Market-wide rankings cover the server-resolved game, not the model's guess.
                    arguments, scoped = enforce_game(block.name, arguments, game_scope)
                    result.scoped_game = result.scoped_game or scoped
                if block.name == price_history_ask.TOOL and pinned_history:
                    arguments = {**arguments, **pinned_history}
                if block.name == mover_pages.TOOL:
                    if next_movers is not None:
                        arguments = dict(next_movers)
                    elif arguments.get("focus") == "movers" or is_movers_question(question):
                        arguments = mover_pages.first_page(arguments, question, mover_pages.previous_page(history))
                arguments_by_id[block.id] = arguments
            writes.plan_round([block.name for block in work])
            outcomes, tools_timed_out = await self._run_tools(work, arguments_by_id, owner_user_id, writes, deadline)
            out_of_time = out_of_time or tools_timed_out
            results_by_id: dict[str, dict[str, Any]] = {}
            for block, outcome in zip(work, outcomes):
                arguments = arguments_by_id[block.id]
                result.tools_used.append(block.name)
                result.tool_calls.append(summarize_tool_call(block.name, arguments))
                result.tool_inputs.append(tool_record(block.name, arguments, outcome.content, outcome.cards))
                # Guard numbers come from the full result; the model reads the compact copy.
                tool_payloads.append(json.dumps(outcome.content, default=str, separators=(",", ":")))
                results_by_id[block.id] = {
                    "type": "tool_result",
                    "tool_use_id": block.id,
                    "content": model_payload(block.name, outcome.content, arguments),
                    **({"is_error": True} if outcome.is_error else {}),
                }
                empty = length_guard.is_empty_result(outcome.content, is_error=outcome.is_error)
                if block.name != "list_facets":
                    empty_flags.append(empty)
                if block.name == "get_price_history":
                    history_empty.append(empty)
                if block.name == "search_cards" and length_guard.is_art_search(arguments):
                    art_search = True
                if outcome.is_error:
                    result.tool_errors.append(block.name)
                for action in [outcome.action, *outcome.more_actions] if outcome.action is not None else ():
                    result.actions.append(action)
                if outcome.action is not None and outcome.action.get("state") == "done":
                    executed_refs.extend(outcome.cards)
                if outcome.chart is not None:
                    charts.append(outcome.chart)
                if outcome.verdict is not None and not outcome.is_error:
                    verdicts.append(outcome.verdict)
                primary = block.name.startswith("propose_") or block.name in (
                    "get_card", ADD_NOW_TOOL, "check_deal", "compare_trade", *TRAY_TOOLS, *bulk_actions.BULK_TOOLS,
                    *collection_moves.TOOLS, *help_actions.TOOLS,
                )
                (primary_refs if primary else other_refs).extend(outcome.cards)
                if outcome.action is not None or (
                    block.name in (*bulk_actions.REMOVE_TOOLS, collection_moves.MOVE_TOOL) and not outcome.is_error
                ):
                    proposal_ids.update(ref["card_id"] for ref in outcome.cards)
                if block.name in LIST_TOOLS:
                    list_ids.update(ref["card_id"] for ref in outcome.cards)
                content = outcome.content if isinstance(outcome.content, dict) else {}
                if content.get("resolved_owned_card_id") or content.get("default_printing_card_id"):
                    printing_settled = True
                owned_version_id = content.get("owned_version_card_id") or owned_version_id
                if block.name == "worth_grading" and not outcome.is_error:
                    grading_lines.append(content.get("list_answer"))
                if block.name in ("search_cards", "check_deal", "compare_trade") and content.get("ask_which") and (
                    content.get("ambiguous")
                ):
                    ask_which = str(content["ask_which"])
                if block.name in ("get_my_collection", "get_portfolio_summary") and not outcome.is_error:
                    read = CollectionRead.from_result(block.name, arguments, content, outcome.cards)
                    collection_reads.append(read)
                    if read.total is not None:
                        not_counted.append(NotCounted.from_content(read.total, content))
                if block.name == "get_market_trends" and not outcome.is_error:
                    set_refs.extend(trend_set_refs(content))
                if block.name == "get_portfolio_summary" and not outcome.is_error:
                    if "movers_page" in content:
                        mover_lists.append(content)
                if block.name == "get_card" and not outcome.is_error and content.get("language_pair"):
                    language_pairs[str(content["card_id"])] = str(content["language_pair"])
                if block.name == "get_my_watchlist" and not outcome.is_error:
                    watchlist_ids.update(ref["card_id"] for ref in outcome.cards)
                    if isinstance(content.get("total_count"), int):
                        watchlist_total = content["total_count"]
                if block.name in SPARKLINE_TOOLS and not outcome.is_error:
                    spark_range = sparkline_fetch_range(block.name, content)
                    for ref in outcome.cards if spark_range else ():
                        sparkline_windows.setdefault(ref["card_id"], (spark_range, ref.get("variant")))
            # Selections resolve after this round's lookups, so a parallel call can name their cards.
            for block in tool_uses:
                if block.name != SHOW_CARDS:
                    continue
                result.tools_used.append(SHOW_CARDS)
                arguments = block.input if isinstance(block.input, dict) else {}
                selection, dropped = select_tiles(arguments.get("cards"), primary_refs + other_refs + extra_refs)
                shown_items = list(arguments.get("cards") or []) if isinstance(arguments.get("cards"), list) else []
                # Owner 2026-11-20: model-written tile headers ("Well known", "Rising Pokémon sets" over
                # card tiles) were vague or wrong; only server rules label tiles (top holdings, missing).
                cards_label = None
                reply: dict[str, Any] = {"shown": len(selection)}
                if dropped:
                    reply["not_shown"] = dropped
                    reply["note"] = "Only cards from this turn's results, the scanned cards, or earlier answers can be shown."
                results_by_id[block.id] = {
                    "type": "tool_result",
                    "tool_use_id": block.id,
                    "content": json.dumps(reply, separators=(",", ":")),
                }
            tool_results = [results_by_id[block.id] for block in tool_uses]
            # Answer text + show_cards in one message: that is the final answer, no extra round.
            if not work and any(
                getattr(block, "type", None) == "text" and str(getattr(block, "text", "")).strip()
                for block in response.content
            ):
                answered_with_selection = True
                break
            earlier_texts.append(_response_text(response))
            if not work and not free_selection_round_used:
                # A lone show_cards round (once) doesn't spend the lookup budget.
                free_selection_round_used = True
                messages.append({"role": "user", "content": tool_results})
                continue
            tool_rounds += 1
            if tool_rounds >= self.config.max_tool_rounds:
                tool_results.append({"type": "text", "text": ROUND_LIMIT_NOTE})
            elif out_of_time or not self._has_time(deadline, FINAL_ANSWER_RESERVE_SECONDS):
                tool_results.append({"type": "text", "text": TIME_LIMIT_NOTE})
            messages.append({"role": "user", "content": tool_results})

        result.stop_reason = "end_turn" if answered_with_selection else getattr(response, "stop_reason", None)
        result.round_limit_hit = tool_rounds >= self.config.max_tool_rounds
        final_raw, tagged = extract_internal_tags(_response_text(response))
        for raw in earlier_texts:
            earlier_tagged = extract_internal_tags(raw)[1]
            if earlier_tagged is not None:
                tagged = (tagged or []) + earlier_tagged
        if tagged is not None:
            # Tiles the model typed as text instead of calling show_cards: same resolution, merged
            # after (and deduped against) the real call's cards.
            picked, _ = select_tiles([*shown_items, *tagged], primary_refs + other_refs + extra_refs)
            if picked or not tagged or selection is not None:
                selection = picked
        text, suggestions = split_suggestions(final_raw, result.stop_reason)
        text = strip_pseudo_calls(_ECHOED_NOTE.sub("", text)).strip()
        executed = [action for action in result.actions if action.get("state") == "done"]
        # The user's top movers: the server writes the list (every card, in order, exact figures).
        # "Went up this week" isn't is_movers_question's wording, and the model's own list was cut (prod 2026-12-31).
        asks_movers = asks_movers or bool(mover_lists) and mover_pages.asks_list(question)
        empty_collection = bool(mover_lists) and all(content.get("collection_empty") for content in mover_lists)
        listed = (
            mover_pages.EMPTY_ANSWER if empty_collection and set(result.tools_used) <= {mover_pages.TOOL, SHOW_CARDS}
            else mover_pages.answer(mover_lists[0])
            if asks_movers and mover_lists and all(content == mover_lists[0] for content in mover_lists)
            and set(result.tools_used) <= {mover_pages.TOOL, SHOW_CARDS} and not is_collection_value_question(question)
            and (next_movers is not None or mover_pages.asked_count(question) > 1)
            and length_guard.turn_kind(question, [mover_pages.TOOL]) != "explanation"
            else None
        )
        grading_line = (
            grading_lines[0]
            if len(grading_lines) == 1 and set(result.tools_used) <= {"worth_grading", SHOW_CARDS}
            and followups.asks_worth_grading(question) else None
        )
        if result.stop_reason != "refusal":
            earlier = [part for part in (substantive_text(raw) for raw in earlier_texts) if part]
            if not suggestions:
                suggestions = next((s for raw in reversed(earlier_texts) if (s := split_suggestions(raw)[1])), [])
            text = merge_answer_parts([*earlier, text])
            if not text and not executed and not (listed or grading_line) and result.stop_reason in ("end_turn", "tool_use"):
                retry = await self._answer_now(messages, result, deadline)
                if retry is not None and getattr(retry, "stop_reason", None) != "refusal":
                    result.stop_reason = getattr(retry, "stop_reason", None)
                    text, retry_suggestions = split_suggestions(_response_text(retry), result.stop_reason)
                    text = strip_pseudo_calls(_ECHOED_NOTE.sub("", text)).strip()
                    suggestions = retry_suggestions or suggestions
        writing = bool(result.actions or writes.pending_removal or writes.pending_create)
        if writing:
            photo_tiles = []
        # Only a card name typed, and the answer asks which one: the server lists every printing.
        printing_list = None
        if text and result.stop_reason != "refusal" and not (
            writing or listed or photo_card_count or photo_refs or owned_version_id
        ):
            printing_list = await self._tiles(
                deadline, lambda: printings.full_list(
                    self.toolbox, question, primary_refs + other_refs, text,
                    asks=asks_to_pick(text), settled=printing_settled, history=history,
                ), fallback=None,
            )
        if executed and (result.stop_reason == "refusal" or not text):
            # The write already happened: the reply must say so and carry Undo.
            result.text = "\n".join(f"{action['summary']}." for action in executed)
            result.actions = executed
        elif result.stop_reason == "refusal":
            result.text, result.status = REFUSAL_TEXT, "error"
            result.actions = []
        elif listed:
            result.text, result.word_limit = listed, mover_pages.word_limit(mover_lists[0])
            chip = mover_pages.suggestion(mover_lists[0])
            result.suggestions = list(dict.fromkeys([*([chip] if chip else []), *suggestions]))[:MAX_SUGGESTIONS]
            if empty_collection:
                result.suggestions = [mover_pages.EMPTY_SUGGESTION]
        elif grading_line:
            result.text, result.suggestions = grading_line, suggestions
        elif printing_list is not None:
            result.text, result.suggestions = printing_list.text, suggestions
            other_refs.extend(printing_list.cards)  # they are this turn's candidates (choice)
        elif result.stop_reason == "max_tokens" and not text:
            result.text, result.status = TOO_LONG_TEXT, "error"
        elif not text:
            result.text, result.status = EMPTY_TEXT, "error"
        else:
            if photo_tiles and photo_followup.names_other_cards(text, photo_tiles, primary_refs + other_refs + extra_refs):
                text = photo_followup.listing(photo_tiles)
            # The app can't render tables: deterministic backstop, no extra call.
            text = length_guard.tables_to_bullets(text)
            if not _DISPUTES_ANSWER.search(question.replace("’", "'")):
                # Before the length guard: a rewrite or trim would keep the correction, or half of it.
                text = self_correction.resolve(
                    text, question, names=[str(ref["name"]) for ref in primary_refs + other_refs if ref.get("name")],
                    backed=length_guard.tool_numbers(tool_payloads), has_history=bool(history),
                )
            text = ensure_total_first(text, question, [
                (read.total, read.label)
                for read in reads_answered(collection_reads, text, question, _mentions_amount) or collection_reads
                if read.total is not None
            ])
            no_data = bool(empty_flags) and all(empty_flags) or bool(history_empty) and all(history_empty)
            looked_up = [name for name in result.tools_used if name != SHOW_CARDS]
            if photo_refs and not result.actions:
                if not asks_to_pick(text):
                    text = photo_scan.unsure_text([str(ref.get("name") or "") for ref in photo_refs])
                ask_which = ask_which or photo_scan.ASK_WHICH
            # Owner hand labels 2026-11-21: deterministic phrase backstops, no extra call.
            text = clean_answer_text(
                text, question, looked_up,
                keep_language=bool(language_pairs) or bool(ask_which) or asks_to_choose(text)
                or bool(_TAP_TO_PICK.search(text)),
            )
            result.word_limit = length_guard.limit_for(
                question, looked_up, no_data=no_data, art_search=art_search, photo_cards=photo_card_count
            )
            result.sentence_limit = length_guard.sentence_limit_for(
                question, looked_up, no_data=no_data, art_search=art_search, photo_cards=photo_card_count
            )
            if photo_refs or followups.is_playful(question, history):
                # Several very short sentences: capped by words only.
                result.word_limit = max(result.word_limit, photo_scan.UNSURE_WORD_LIMIT if photo_refs else 60)
                result.sentence_limit = None
            if mover_lists and (asks_movers or len(re.findall(r"^- ", text, re.MULTILINE)) > 1):
                # One bullet per mover: the usual cap would cut a 10-card list.
                result.word_limit = max(result.word_limit, mover_pages.word_limit(mover_lists[-1]))
                result.sentence_limit = None
            # The disclaimer goes in BEFORE the guard (whose trim keeps the 'not a prediction' line), so the
            # final text is within the limit; the appended choice question still reserves its words.
            if length_guard.needs_disclaimer(text, looked_up):
                text = length_guard.add_disclaimer(text)
            appended = ensure_choice_question(text, ask_which) != text
            reserve = length_guard.word_count(ask_which or "") if appended else 0
            text = await self._enforce_length(
                text, result, tool_payloads, reserve=reserve, reserve_sentences=int(appended),
                names=[str(ref["name"]) for ref in primary_refs + other_refs + extra_refs if ref.get("name")],
                no_language=(art_search or "list_facets" in looked_up) and not length_guard.asks_language(question),
                deadline=deadline,
            )
            if length_guard.needs_disclaimer(text, looked_up):
                # The guard dropped a model-worded disclaimer: re-add ours and re-trim around it.
                text = length_guard.add_disclaimer(text)
                words = max(10, (result.word_limit or 0) - reserve)
                sentences = max(1, result.sentence_limit - int(appended)) if result.sentence_limit else None
                if result.word_limit and length_guard.over_limit(text, words, sentences):
                    text = length_guard.trim_to_limit(text, words, sentences)
            text = ensure_not_counted_line(text, not_counted)
            if MOVER_LIST_TOOLS & set(looked_up) or is_movers_question(question):
                text = length_guard.bullet_prose_cards(
                    text, [str(ref["name"]) for ref in primary_refs + other_refs if ref.get("name")]
                )
            text = followups.order_price_ranked_bullets(text)
            text = ensure_choice_question(length_guard.bold_bullet_figures(text), ask_which)
            # Rewrites can echo markup too: nothing tag-shaped reaches the app.
            result.text = strip_internal_tags(text) + ("…" if result.stop_reason == "max_tokens" else "")
            result.suggestions = suggestions
        if result.status == "ok":
            if executed_refs:
                # A direct add shows just the card it added, with the new quantity.
                selection, cards_label = executed_refs, None
            elif listed:
                # Exactly the listed cards, in the list's order, at the price each bullet gives.
                selection = [
                    {**ref, "price_usd": item["to_usd"]}
                    for item in mover_lists[0]["movers"] for ref in card_refs(item)[:1]
                ]
            elif printing_list is not None or photo_tiles:
                selection, cards_label = printing_list.cards if printing_list is not None else photo_tiles, None
            elif grading_line:
                selection, cards_label = [], None  # the list card shows every card
            elif owned_version_id and selection and asks_to_pick(result.text):
                own = [ref for ref in other_refs if ref["card_id"] == owned_version_id][:1]
                selection = own + [ref for ref in selection if ref["card_id"] != owned_version_id]
            fixed = bool(executed_refs or listed or grading_line or printing_list is not None or photo_tiles)
            turn_refs = primary_refs + other_refs
            answered = [] if fixed else reads_answered(collection_reads, result.text, question, _mentions_amount)
            if answered:
                # "My One Piece collection": no tiles from the whole-collection lookup made beside it.
                kept_ids = proposal_ids | set(context_card_ids or [])
                turn_refs = without_other_scopes(turn_refs, collection_reads, answered, result.text, kept_ids)
                if selection:
                    selection = without_other_scopes(selection, collection_reads, answered, result.text, kept_ids) or None
            holding_refs = [ref for read in answered or collection_reads for ref in read.holdings]
            result.cards, result.cards_label, result.cards_view_all, result.charts = await self._tiles(
                deadline, lambda: self.toolbox.build_tiles(
                    owner_user_id=owner_user_id,
                    turn_refs=turn_refs,
                    selection=selection,
                    label=cards_label,
                    text=result.text,
                    charts=[] if printing_list is not None else _distinct_charts(charts),
                    watchlist_ids=watchlist_ids,
                    watchlist_total=watchlist_total,
                    sparkline_windows=sparkline_windows,
                    extra_refs=extra_refs,
                    keep_ids=set(context_card_ids or []),
                    always_ids=proposal_ids,
                    list_ids=list_ids,
                    question=question,
                    fixed=fixed,
                    collapse_art=not (listed or printing_list is not None or photo_tiles),
                    holding_refs=holding_refs,
                    language_pairs=language_pairs,
                    tools_used=set(result.tools_used),
                    art_search=art_search,
                    photo_printings={} if listed else one_printing,
                ),
                fallback=([], None, None, []),
            )
            if photo_card_count > 1 and result.cards:
                # A photo's cards: the tiles follow the bullet order (owner 2026-12-07).
                result.cards = tiles_in_text_order(result.cards, result.text)
            if set_refs and not result.actions:
                # A set-level answer shows the sets it names, not cards.
                result.sets, result.cards = await self._tiles(
                    deadline,
                    lambda: self.toolbox.build_set_tiles(set_refs, result.text, result.cards, result.charts),
                    fallback=([], result.cards),
                )
                if result.sets and not result.cards:
                    result.cards_label, result.cards_view_all = None, None
            # An ambiguous add/update, or any answer asking the user to pick one of this turn's
            # candidates: the candidate tiles become tap-to-pick choices.
            turn_card_ids = {str(ref["card_id"]) for ref in primary_refs + other_refs}
            result.choice = pick_choice.pick_printing_choice(
                f"add {question}" if followups.answers_add_ask(history, question) else question,
                cards=result.cards, actions=result.actions, turn_card_ids=turn_card_ids,
                asks_to_pick=bool(ask_which) or asks_to_pick(result.text),
            ) if not photo_tiles else None
            if result.choice is not None:
                # Every tile of a choice is a candidate: a tap on an earlier card would "pick" it.
                result.cards = [card for card in result.cards if str(card.get("card_id")) in turn_card_ids]
                result.text = pick_choice.with_tap_hint(pick_choice.strip_detail_asks(result.text, result.choice))
            elif result.cards and not result.sets and not result.actions and not (
                writes.pending_removal or writes.pending_create
            ):
                # Owner hand labels 2026-11-21: the text names every card it shows (short replies)
                # and any "Here are N" matches the tiles.
                if not (listed or ask_which or asks_to_choose(result.text) or _TAP_TO_PICK.search(result.text)):
                    result.text = await self._name_shown_tiles(
                        result.text, question, result, tool_payloads, deadline=deadline
                    )
                result.text = length_guard.fix_shown_count(result.text, len(result.cards))
                if not listed and photo_card_count <= 1:  # a photo's bullets are one per card found
                    result.text = length_guard.fix_partial_bullets(result.text, result.cards)
            result.verdicts = _distinct_verdicts(verdicts)
            if writes.pending_removal:
                # Removals ask once, in plain text; the service runs the batch on the user's "okay".
                result.pending_removal = writes.pending_removal
                result.text = bulk_actions.removal_ask(writes.pending_removal)
                result.choice = None
                result.suggestions = [bulk_actions.CONFIRM_SUGGESTION]
            elif writes.pending_create:
                # A move into a collection that doesn't exist asks once, in plain text; the
                # service creates it and moves the cards on the user's yes.
                result.pending_create = writes.pending_create
                result.text = collection_moves.create_ask(
                    writes.pending_create["name"], writes.pending_create.get("card_names") or []
                )
                result.choice = None
                result.suggestions = list(collection_moves.YES_NO_SUGGESTIONS)
        # Last, after every trim, rewrite and tile count: "Here are the next three:" over two bullets.
        result.text = length_guard.fix_list_counts(result.text)
        # Which collection each owned tile is in ("Own ×1 · Test"), when the owner has several.
        # The connection is per thread, so it is read inside the worker.
        cards = result.cards
        result.cards = await asyncio.to_thread(
            lambda: holding_labels.with_collections(self.toolbox.conn, owner_user_id, cards)
        )
        result.latency_ms = int((time.monotonic() - started) * 1000)
        return result
