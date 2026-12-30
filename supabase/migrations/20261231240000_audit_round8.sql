-- Audit round 8 prompt libraries.
create table if not exists public.classic_questions (idx integer primary key, body text not null, mild boolean not null);
create table if not exists public.mode_prompts (mode text not null, body text not null, mild boolean not null, primary key (mode, body));
insert into public.classic_questions (idx, body, mild) values (0, 'What''s the freakiest thing you''ve ever done in bed that you''ve never told anyone?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (1, 'Who in this room would you hook up with tonight if nobody ever found out?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (2, 'What''s the most embarrassing thing that''s happened to you during sex?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (3, 'Have you ever faked it? How many times and with who?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (4, 'What''s the wildest sext you''ve ever sent? Read it word for word.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (5, 'Who''s someone you''ve hooked up with that you''d deny to anyone in this room?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (6, 'What''s the shortest time you''ve known someone before hooking up? What happened after?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (7, 'Have you ever hooked up with two people in the same friend group? Did they find out?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (8, 'What''s something you''re into that you''ve never told a partner because you thought they''d judge you?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (9, 'Who in this room do you think is the freakiest and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (10, 'What''s your actual body count? No rounding down. The room will know if you''re lying.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (11, 'Who in this room have you talked the most shit about? What did you say?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (12, 'What''s the shadiest thing you''ve ever done for money and how much was it?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (13, 'Have you ever hooked up with a friend''s ex? Did they find out?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (14, 'What''s the biggest secret you''re keeping from your best friend right now?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (15, 'Who''s the most questionable person you''ve hooked up with? Why was it questionable?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (16, 'What''s the worst thing you''ve done to an ex that you never told anyone?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (17, 'Have you ever gone through someone''s phone? What did you find?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (18, 'What''s the most money you''ve lost being stupid? Be specific.', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (19, 'Have you ever lied about how much money you make? By how much?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (20, 'What''s a promise you made to someone and completely broke without feeling bad?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (21, 'Have you ever taken credit for someone else''s work? What happened after?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (22, 'Who in this room do you trust the least and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (23, 'What''s the pettiest reason you''ve ever ended a friendship?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (24, 'Have you ever faked an emotion to manipulate someone into doing what you wanted?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (25, 'Who in this room have you had a sex dream about? Describe the vibe.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (26, 'What''s the most illegal thing you''ve done that you''d go to jail for if caught?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (27, 'If you had to hook up with one person in this room who would it be and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (28, 'What''s something you did drunk that you''ve never told a single soul?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (29, 'Have you ever caught feelings for someone in a relationship and tried to make a move?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (30, 'What''s the most unhinged thing you''ve done after a breakup?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (31, 'Who in this room would you absolutely never date and why? Be honest.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (32, 'What''s something on your phone right now that would ruin you if everyone saw it?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (33, 'Have you ever lied to someone in this room about something serious? What was it?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (34, 'What''s the worst thing you''ve done that you genuinely feel zero guilt about?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (35, 'If everyone in this room''s search history got leaked whose would be the most embarrassing?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (36, 'Have you ever used someone just because they were useful to you? Who?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (37, 'What''s a fantasy you have that you''d never say out loud? Say it now.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (38, 'Who in this room is the worst liar and what''s the biggest lie you''ve caught them in?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (39, 'If you had to rank everyone in this room by attractiveness out loud right now do it.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (40, 'What''s the biggest lie you''ve ever told your parents and do they still believe it?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (41, 'Have you ever pretended to be someone''s friend just to get something from them?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (42, 'What''s the most embarrassing thing you''ve been caught doing?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (43, 'Who was your most toxic ex and what made them toxic? Or were you the toxic one?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (44, 'Have you ever cheated on a test or an assignment? How and did you get caught?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (45, 'What''s a red flag you have that you know about but refuse to fix?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (46, 'Who in this room do you think is the biggest player and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (47, 'What''s the most embarrassing thing in your camera roll right now?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (48, 'Have you ever pretended to be drunker than you were to get out of something?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (49, 'What''s a secret you know about someone in this room that they don''t know you know?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (50, 'If you had to date someone in this room for a month who and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (51, 'What''s the weirdest place you''ve ever hooked up?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (52, 'Have you ever sent a risky text to the wrong person? What happened?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (53, 'What''s something you''ve done that if it was recorded would go viral for the wrong reasons?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (54, 'Who in this room gives off the most main character energy and who gives NPC energy?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (55, 'What''s the most embarrassing thing you''ve cried about?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (56, 'If someone offered you $10,000 to never talk to one person in this room again who would you pick?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (57, 'What''s the worst date you''ve ever been on and what made it so bad?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (58, 'Have you ever stalked someone''s social media so deep you accidentally liked an old photo?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (59, 'What''s a hill you''ll die on that everyone else thinks is insane?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (60, 'Rate everyone in this room 1-10 out loud. No ties allowed.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (61, 'What''s the most sus thing on your screen time report right now?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (62, 'Who in this room do you think secretly hates you and why?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (63, 'If you could read one person in this room''s mind for a day who and what do you think you''d find?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (64, 'What''s the most manipulative thing you''ve done in a relationship that actually worked?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (65, 'Who in this room would be the worst to be stuck on a deserted island with and why?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (66, 'What''s the biggest lie you''ve told THIS WEEK?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (67, 'If everyone in this room had a leaked notes app whose would be the most unhinged?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (68, 'Have you ever made someone cry on purpose? What did you do?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (69, 'What''s something about yourself that if people really knew they''d look at you different?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (70, 'Who in this room are you lowkey jealous of and what specifically makes you jealous?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (71, 'What''s the worst thing someone in this room has done to you that they think you''re over but you''re not?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (72, 'Describe your type and then point to the person in this room who fits it the most.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (73, 'What''s the most delusional thing you currently believe about yourself?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (74, 'If you had to pick one person in this room to be your ride or die forever and cut everyone else off who?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (75, 'What''s something you''ve done that you''ll take to the grave? Actually no say it right now.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (76, 'Who in this room would you trust with your unlocked phone for 5 minutes and who absolutely not?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (77, 'Have you ever ruined something good because you got bored? What was it?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (78, 'What''s the most toxic trait you look for in a partner that you know is a red flag but you love it?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (79, 'If this room had a group chat without you in it what do you think they''d say about you?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (80, 'When''s the last time you shit yourself as an adult? Full story.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (81, 'When''s the last time you peed yourself? Where were you?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (82, 'Have you ever woken up next to someone and had no idea how you got there?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (83, 'Have you ever hooked up with someone and genuinely couldn''t remember it the next day?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (84, 'When''s the last time you completely blacked out? What did people tell you happened?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (85, 'Have you ever caught feelings for a friend''s partner and never told anyone?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (86, 'Have you ever been caught watching something you''d die if anyone knew about?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (87, 'What''s the longest you''ve gone without showering and what finally made you?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (88, 'Have you ever cried during sex? What happened?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (89, 'What''s the most embarrassing thing in your search history RIGHT NOW?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (90, 'What''s your most embarrassing bathroom emergency story? Don''t spare details.', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (91, 'Have you ever sent a text to the wrong person that changed everything?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (92, 'Have you ever snooped through someone''s phone? What did you actually find?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (93, 'What''s the worst thing you''ve ever said about your best friend behind their back?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (94, 'Have you ever thrown up on someone during a hookup?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (95, 'What''s the most desperate thing you''ve done when you were lonely at 2am?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (96, 'What''s the most embarrassing medical situation you''ve ever had to explain to a doctor?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (97, 'Have you ever been walked in on at the worst possible moment? By who?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (98, 'What''s something you did in high school that could still ruin your reputation today?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (99, 'Have you ever clogged someone else''s toilet and just left without saying anything?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (100, 'Have you ever lied about being single when you weren''t? What happened?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (101, 'What''s the most humiliating rejection you''ve ever experienced? Public or private?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (102, 'Have you ever been so drunk you lost something you STILL haven''t found?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (103, 'What''s the most embarrassing reason you''ve been to the ER?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (104, 'Have you ever cried in public and couldn''t stop? What caused it?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (105, 'Have you ever walked in on someone else doing something they didn''t want you to see?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (106, 'Have you ever had a crush on a teacher or boss? Did you act on it?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (107, 'What happened to you that you''ll literally never tell your parents about?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (108, 'Have you ever been caught in a lie that completely blew up in your face?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (109, 'Have you ever accidentally liked a photo from YEARS deep in someone''s page? Did they notice?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (110, 'What''s the worst first date you''ve ever been on? What made it so bad?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (111, 'Have you ever ghosted someone who genuinely cared about you? Do you regret it?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (112, 'Have you ever stalked an ex''s new partner online? How deep did you go?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (113, 'What secret would end a friendship if it came out right now?', false) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (114, 'What''s something you''ve done that you''d literally pay money for people to forget?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (115, 'What''s a small lie you tell so often it barely feels like lying?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (116, 'What''s the most childish thing you still do when nobody is watching?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.classic_questions (idx, body, mild) values (117, 'Who in this room would survive a zombie apocalypse the longest, and why?', true) on conflict (idx) do update set body = excluded.body, mild = excluded.mild;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a small habit you hope nobody notices?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is the last thing you pretended to understand?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a compliment you still remember?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is the most ordinary thing that made your day?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a rule you quietly ignore?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is the snack you would defend?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a song you know every word of?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is the last excuse you used to leave early?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is something you are weirdly proud of?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a place you go when you want quiet?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is the chore you always put off?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'What is a nickname you never asked for?', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the most embarrassing thing that happened to you in public.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you completely bombed at something you thought you''d be good at.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the worst text you accidentally sent to the wrong person.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you got caught doing something you shouldn''t have been doing.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about your most embarrassing moment at a party.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the craziest thing you''ve ever done on a dare.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the wildest night out you''ve ever had.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you broke a rule and almost got caught.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the most random encounter you''ve had with a stranger.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time something unbelievable happened that nobody believed.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about your worst first date ever.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the most awkward encounter with an ex.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you said ''I love you'' and it went wrong.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the worst pickup line someone ever used on you — or you used on someone.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you got friend-zoned in the most brutal way.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the biggest lie you ever told that somehow worked out.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you pretended to know something and got way in over your head.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the most money you ever wasted on something stupid.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you had to fake being an expert at something.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a childhood memory that still makes you cringe.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a secret you kept from your best friend for way too long.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you did something petty and don''t regret it at all.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about the shadiest thing you''ve ever gotten away with.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about a time you completely overreacted to something minor.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('liar', 'Tell us about something you did that you''d never want your parents to know about.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most embarrassing thing that happened to you in public.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you completely bombed at something you thought you''d be good at.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the worst text you accidentally sent to the wrong person.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you got caught doing something you shouldn''t have been doing.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about your most embarrassing moment at a party.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the craziest thing you''ve ever done on a dare.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you broke a rule and almost got caught.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most random encounter you''ve had with a stranger.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time something unbelievable happened that nobody believed.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about your worst first date ever.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the biggest lie you ever told that somehow worked out.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you pretended to know something and got way in over your head.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most money you ever wasted on something stupid.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you had to fake being an expert at something.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a childhood memory that still makes you cringe.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you got hopelessly lost and refused to ask for directions.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the worst haircut or outfit you ever committed to in public.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you laughed at the worst possible moment.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a school or work fail that still makes you wince.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you tried to impress someone and it backfired immediately.', true) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most embarrassing thing that happened to you in public.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you completely bombed at something you thought you''d be good at.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the worst text you accidentally sent to the wrong person.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you got caught doing something you shouldn''t have been doing.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about your most embarrassing moment at a party.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the craziest thing you''ve ever done on a dare.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the wildest night out you''ve ever had.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you broke a rule and almost got caught.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most random encounter you''ve had with a stranger.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time something unbelievable happened that nobody believed.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about your worst first date ever.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most awkward encounter with an ex.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you said ''I love you'' and it went wrong.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the worst pickup line someone ever used on you — or you used on someone.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you got friend-zoned in the most brutal way.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the biggest lie you ever told that somehow worked out.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you pretended to know something and got way in over your head.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the most money you ever wasted on something stupid.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you had to fake being an expert at something.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a childhood memory that still makes you cringe.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a secret you kept from your best friend for way too long.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you did something petty and don''t regret it at all.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about the shadiest thing you''ve ever gotten away with.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about a time you completely overreacted to something minor.', false) on conflict do nothing;
insert into public.mode_prompts (mode, body, mild) values ('storyteller', 'Tell us about something you did that you''d never want your parents to know about.', false) on conflict do nothing;

-- Audit round 8. Devnet only.

alter table public.powerup_receipts add column if not exists deposit_state text not null default 'unsigned';
alter table public.powerup_draws add column if not exists transfer_confirmed_at timestamptz;
alter table public.powerup_claims add column if not exists confirmed_at timestamptz;

create or replace function public.guard_receipt_signature()
returns trigger language plpgsql as $$
begin
  if old.pending_sig is not null and new.pending_sig is distinct from old.pending_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  if old.tx_sig is not null and new.tx_sig is distinct from old.tx_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  if old.intent_locked and (
    new.match_id is distinct from old.match_id
    or new.card_id is distinct from old.card_id
    or new.player_wallet is distinct from old.player_wallet
    or new.round is distinct from old.round
    or new.intent_kind is distinct from old.intent_kind
    or new.intent_mint is distinct from old.intent_mint
  ) then
    raise exception 'play intent is immutable';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_guard_receipt_signature on public.powerup_receipts;
create trigger trg_guard_receipt_signature
  before update on public.powerup_receipts
  for each row execute function public.guard_receipt_signature();

create or replace function public.reject_terminal_vote()
returns trigger language plpgsql as $$
declare
  g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if not found or g.status in ('gameover', 'cancelled') then
    raise exception 'game is over';
  end if;
  if g.status is distinct from 'playing' and g.status is distinct from 'voting' then
    raise exception 'game is not accepting votes';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_reject_terminal_vote on public.votes;
create trigger trg_reject_terminal_vote before insert on public.votes
  for each row execute function public.reject_terminal_vote();
drop trigger if exists trg_reject_terminal_question_vote on public.question_votes;
create trigger trg_reject_terminal_question_vote before insert on public.question_votes
  for each row execute function public.reject_terminal_vote();

create or replace function public.register_play_intent(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  g public.games%rowtype;
  card public.powerup_cards%rowtype;
  receipt public.powerup_receipts%rowtype;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  if g.current_round is distinct from p_round then raise exception 'stale round'; end if;
  select * into card from public.powerup_cards where id = p_card_id for update;
  if not found or card.owner_wallet is distinct from p_wallet then raise exception 'this card is not in your hand'; end if;
  select * into receipt from public.powerup_receipts
    where player_wallet = p_wallet and accepted = false and reconciled = false and deposit_state in ('unsigned', 'broadcast', 'confirmed')
    order by created_at desc limit 1 for update;
  if found and receipt.id is distinct from p_receipt then
    if receipt.deposit_state = 'unsigned' then
      update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = receipt.id;
    else
      return receipt;
    end if;
  end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if found then
    if receipt.deposit_state = 'unsigned' and receipt.pending_sig is null and (
      receipt.match_id is distinct from g.match_id or receipt.intent_mint is distinct from card.mint_address or receipt.card_id is distinct from p_card_id
    ) then
      update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = receipt.id;
    elsif receipt.game_id is distinct from p_game_id
      or receipt.match_id is distinct from g.match_id
      or receipt.card_id is distinct from p_card_id
      or receipt.player_wallet is distinct from p_wallet
      or receipt.round is distinct from p_round
      or receipt.intent_kind is distinct from card.kind
      or receipt.intent_mint is distinct from card.mint_address then
      raise exception 'play intent is immutable';
    else
      return receipt;
    end if;
  end if;
  insert into public.powerup_receipts (
    id, game_id, match_id, card_id, player_wallet, round, accepted, intent_kind, intent_mint, intent_locked, deposit_state
  ) values (
    p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, false, card.kind, card.mint_address, true, 'unsigned'
  ) returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.record_play_signature(p_receipt text, p_sig text)
returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_sig is null or p_sig = '' then raise exception 'signed asset transfer required'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.pending_sig is not null and receipt.pending_sig is distinct from p_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  update public.powerup_receipts
    set pending_sig = coalesce(pending_sig, p_sig),
        tx_sig = coalesce(tx_sig, p_sig),
        deposit_state = case when deposit_state = 'unsigned' then 'broadcast' else deposit_state end
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.cancel_unsigned_intent(p_receipt text, p_wallet text)
returns void language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then return; end if;
  if receipt.player_wallet is distinct from p_wallet then raise exception 'this deposit belongs to another wallet'; end if;
  if receipt.deposit_state <> 'unsigned' or receipt.pending_sig is not null then
    raise exception 'only an unsigned deposit can be cancelled';
  end if;
  update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = p_receipt;
end;
$$;

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  v_result jsonb;
  deadline timestamptz;
  card public.powerup_cards%rowtype;
  receipt public.powerup_receipts%rowtype;
  g public.games%rowtype;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.accepted then return receipt.result; end if;
  select * into card from public.powerup_cards where id = receipt.card_id for update;
  if not found then raise exception 'card missing'; end if;
  if receipt.game_id is distinct from p_game_id
    or receipt.match_id is distinct from g.match_id
    or receipt.card_id is distinct from p_card_id
    or receipt.player_wallet is distinct from p_wallet
    or receipt.round is distinct from p_round
    or receipt.round is distinct from g.current_round
    or receipt.intent_kind is distinct from card.kind
    or receipt.intent_mint is distinct from card.mint_address then
    raise exception 'play intent does not match this deposit';
  end if;
  if receipt.pending_sig is null and p_tx_sig is not null then
    perform public.record_play_signature(p_receipt, p_tx_sig);
  elsif p_tx_sig is not null and receipt.pending_sig is distinct from p_tx_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  v_result := public.accept_play_round5(p_receipt, receipt.game_id, receipt.card_id, receipt.player_wallet, receipt.round, card.kind, coalesce(receipt.pending_sig, p_tx_sig));
  select phase_deadline_at into deadline from public.games where id = p_game_id;
  v_result := v_result || jsonb_build_object('phase_deadline_at', deadline);
  update public.powerup_receipts set result = v_result, deposit_state = 'applied', accepted = true where id = p_receipt;
  return v_result;
end;
$$;

create or replace function public.cast_question_vote(
  p_game_id uuid, p_round integer, p_voter text, p_question_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
  submission public.question_submissions%rowtype;
begin
  select * into g from public.games where id = p_game_id;
  if not found then raise exception 'game missing'; end if;
  if g.status in ('gameover', 'cancelled') or g.status <> 'playing' then raise exception 'game is over'; end if;
  if g.current_round is distinct from p_round then raise exception 'vote is for another round'; end if;
  if g.game_phase is distinct from 'voting-question' then raise exception 'question voting is closed'; end if;
  select * into submission from public.question_submissions where id = p_question_id;
  if not found or submission.game_id <> p_game_id or submission.round <> p_round or submission.match_id is distinct from g.match_id then
    raise exception 'question not found for this match';
  end if;
  insert into public.question_votes (game_id, match_id, round, voter_wallet, question_id)
  values (p_game_id, g.match_id, p_round, p_voter, p_question_id);
  update public.question_submissions set votes = votes + 1 where id = p_question_id;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;

create or replace function public.advance_phase_server(
  p_game_id uuid, p_match_id uuid, p_from text, p_to text
) returns public.games language plpgsql security definer as $$
declare
  g public.games%rowtype;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id then raise exception 'stale match'; end if;
  if g.status <> 'playing' then raise exception 'game is over'; end if;
  if g.game_phase is distinct from p_from then raise exception 'phase is not ready to advance'; end if;
  if not (
    (p_from = 'submitting-questions' and p_to = 'voting-question')
    or (p_from = 'voting-question' and p_to = 'answering')
    or (p_from = 'liar-discuss' and p_to = 'liar-vote')
    or (p_from = 'liar-vote' and p_to = 'liar-reveal')
    or (p_from = 'storyteller-prep' and p_to = 'storyteller-telling')
    or (p_from = 'storyteller-telling' and p_to = 'cross-exam')
    or (p_from = 'cross-exam' and p_to = 'voting-honesty')
  ) then
    raise exception 'illegal phase advance';
  end if;
  update public.games set game_phase = p_to where id = p_game_id returning * into g;
  return g;
end;
$$;

create or replace function public.initialize_next_round(
  p_game_id uuid, p_match_id uuid, p_from_round integer, p_next_hot_seat text, p_start boolean default false
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  mode text;
  bag text[];
  next_round integer;
  prompt text;
  used text[];
  used_idx integer[];
  qidx integer;
  liar text;
  prev_liar text;
  deadline timestamptz;
  phase text;
  history jsonb;
  spicy boolean;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id then raise exception 'stale match'; end if;
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  if not p_start and g.current_round is distinct from p_from_round then raise exception 'stale round'; end if;
  next_round := case when p_start then 0 else p_from_round + 1 end;
  spicy := coalesce(g.spice, 'mild') = 'spicy';
  bag := coalesce(g.ffa_bag, '{}');
  if g.question_mode = 'free-for-all' then
    if coalesce(array_length(bag, 1), 0) = 0 then
      select array_agg(item order by random()) into bag from unnest(array['classic','exposer','storyteller','liar']) item;
    end if;
    mode := bag[1];
    bag := bag[2:];
  else
    mode := coalesce(g.question_mode, 'classic');
  end if;
  history := coalesce(g.hot_seat_history, '{}'::jsonb) || jsonb_build_object(next_round::text, p_next_hot_seat);
  used_idx := coalesce(g.used_question_indices, '{}');
  qidx := g.current_question_index;
  if mode = 'liar' then
    used := coalesce(g.used_liar_prompts, '{}');
    select body into prompt from public.mode_prompts
      where mode_prompts.mode = 'liar' and (spicy or mode_prompts.mild) and not (body = any(used))
      order by random() limit 1;
    if prompt is null then
      select body into prompt from public.mode_prompts where mode_prompts.mode = 'liar' and (spicy or mode_prompts.mild) order by random() limit 1;
    end if;
    select liar_wallet into prev_liar from public.liar_secrets where game_id = p_game_id and round = next_round - 1;
    select wallet_address into liar from public.players
      where game_id = p_game_id and (prev_liar is null or wallet_address <> prev_liar)
      order by random() limit 1;
    if liar is null then
      select wallet_address into liar from public.players where game_id = p_game_id order by random() limit 1;
    end if;
    if liar is null then raise exception 'no players'; end if;
    insert into public.liar_secrets (game_id, round, liar_wallet)
    values (p_game_id, next_round, liar)
    on conflict (game_id, round) do update set liar_wallet = excluded.liar_wallet;
    delete from public.liar_votes where game_id = p_game_id and round = next_round;
    phase := 'liar-discuss';
    deadline := now() + interval '60 seconds';
    used := array_append(used, prompt);
  elsif mode = 'storyteller' then
    used := coalesce(g.used_storyteller_prompts, '{}');
    select body into prompt from public.mode_prompts
      where mode_prompts.mode = 'storyteller' and (spicy or mode_prompts.mild) and not (body = any(used))
      order by random() limit 1;
    if prompt is null then
      select body into prompt from public.mode_prompts where mode_prompts.mode = 'storyteller' and (spicy or mode_prompts.mild) order by random() limit 1;
    end if;
    phase := 'storyteller-prep';
    deadline := now() + interval '20 seconds';
    used := array_append(used, prompt);
  elsif mode = 'exposer' then
    prompt := '';
    phase := 'submitting-questions';
    deadline := now() + interval '45 seconds';
  else
    select idx, body into qidx, prompt from public.classic_questions
      where (spicy or mild) and not (idx = any(used_idx))
      order by random() limit 1;
    if prompt is null then
      select idx, body into qidx, prompt from public.classic_questions where spicy or mild order by random() limit 1;
    end if;
    used_idx := array_append(used_idx, qidx);
    phase := 'answering';
    deadline := null;
    mode := 'classic';
  end if;
  update public.games set
    status = case when p_start then 'playing' else status end,
    current_round = next_round,
    current_hot_seat_player = p_next_hot_seat,
    game_phase = phase,
    current_round_mode = mode,
    current_question_index = case when mode = 'classic' then qidx else current_question_index end,
    current_question_text = prompt,
    used_question_indices = case when mode = 'classic' then used_idx else used_question_indices end,
    storyteller_prompt = case when mode in ('liar', 'storyteller') then prompt else null end,
    storyteller_choice = null,
    phase_deadline_at = deadline,
    ffa_bag = bag,
    hot_seat_history = history,
    used_liar_prompts = case when mode = 'liar' then used else used_liar_prompts end,
    used_storyteller_prompts = case when mode = 'storyteller' then used else used_storyteller_prompts end,
    liar_wallet = null,
    liar_votes = '{}'::jsonb,
    pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb,
    winning_question_author = null,
    last_round_deltas = '{}'::jsonb,
    dig_deeper = jsonb_build_object('lifetime', coalesce((dig_deeper->>'lifetime')::int, 0))
  where id = p_game_id;
  select * into g from public.games where id = p_game_id;
  return jsonb_build_object(
    'current_round', g.current_round,
    'current_hot_seat_player', g.current_hot_seat_player,
    'game_phase', g.game_phase,
    'current_round_mode', g.current_round_mode,
    'current_question_index', g.current_question_index,
    'current_question_text', g.current_question_text,
    'phase_deadline_at', g.phase_deadline_at,
    'ffa_bag', to_jsonb(g.ffa_bag),
    'pot_raise', g.pot_raise,
    'player_credits', g.player_credits,
    'status', g.status
  );
end;
$$;

create or replace function public.reserve_card_tap(
  p_id uuid, p_uid text, p_counter integer, p_picc text, p_cmac text, p_dev boolean
) returns uuid language plpgsql security definer as $$
declare
  bumped integer;
begin
  if not p_dev then
    update public.cards
      set last_counter = p_counter, last_tap_at = now()
      where uid_hex = p_uid and status <> 'blocked' and last_counter < p_counter;
    get diagnostics bumped = row_count;
    if bumped <> 1 then raise exception 'Tap your card again to get a fresh link'; end if;
  end if;
  insert into public.tap_reservations (id, picc, cmac, dev, uid_hex, tap_counter, expires_at)
  values (p_id, p_picc, p_cmac, p_dev, nullif(p_uid, ''), p_counter, now() + interval '10 minutes');
  return p_id;
end;
$$;

revoke all on function public.record_play_signature(text, text) from public, anon, authenticated;
revoke all on function public.cancel_unsigned_intent(text, text) from public, anon, authenticated;
revoke all on function public.reserve_card_tap(uuid, text, integer, text, text, boolean) from public, anon, authenticated;
grant execute on function public.record_play_signature(text, text) to service_role;
grant execute on function public.cancel_unsigned_intent(text, text) to service_role;
grant execute on function public.reserve_card_tap(uuid, text, integer, text, text, boolean) to service_role;
grant execute on function public.register_play_intent(text, uuid, text, text, integer) to service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.initialize_next_round(uuid, uuid, integer, text, boolean) to anon, authenticated, service_role;
grant execute on function public.advance_phase_server(uuid, uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.cast_question_vote(uuid, integer, text, uuid) to anon, authenticated, service_role;
