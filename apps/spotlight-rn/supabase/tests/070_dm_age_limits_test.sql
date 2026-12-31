-- pgTAP — social_35 DM age limits: under-18 (or undeclared) accounts need a mutual follow to DM,
-- in both directions, adults are untouched, and nobody can read who is limited.

begin;
set local search_path to public, extensions, pg_temp;
create extension if not exists pgtap;

select plan(12);

create temporary table r(n text, ok boolean) on commit drop;
grant all on r to authenticated;
insert into auth.users(instance_id,id,aud,role,email,encrypted_password,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', v, 'authenticated','authenticated', v||'@age.test','',now(),now(),'{}','{}'
from (values ('aaaaaaaa-0000-4000-8000-000000000001'::uuid),('aaaaaaaa-0000-4000-8000-000000000002'),('aaaaaaaa-0000-4000-8000-000000000003')) x(v);
create function pg_temp.as_user(u text) returns void language plpgsql as $f$ begin
 perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text, true); end $f$;
create function pg_temp.try(q text) returns boolean language plpgsql as $f$ begin execute q; return true; exception when insufficient_privilege then return false; end $f$;
set local role authenticated;
-- A=..1 minor, B=..2 adult, C=..3 adult
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
insert into conversations(id,is_group,created_by) values('bbbbbbbb-0000-4000-8000-000000000001',false,auth.uid());
insert into conversation_participants(conversation_id,user_id) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid());
insert into r select 'adult can add future minor before limit', pg_temp.try($q$insert into conversation_participants(conversation_id,user_id) values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001')$q$);
insert into r select 'send before limit', pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'hi')$q$);
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000001');
select set_my_dm_limit(true); select set_my_dm_limit(true);
insert into r select 'minor cannot send to stranger', not pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'x')$q$);
insert into r select 'table unreadable', not pg_temp.try('select * from dm_age_limits');
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
insert into r select 'stranger cannot send to minor', not pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'x')$q$);
insert into r select 'conversation reads limited', conversation_dm_limited('bbbbbbbb-0000-4000-8000-000000000001');
insert into conversations(id,is_group,created_by) values('bbbbbbbb-0000-4000-8000-000000000002',false,auth.uid());
insert into conversation_participants(conversation_id,user_id) values('bbbbbbbb-0000-4000-8000-000000000002',auth.uid());
insert into r select 'stranger cannot open thread with minor', not pg_temp.try($q$insert into conversation_participants(conversation_id,user_id) values('bbbbbbbb-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000001')$q$);
insert into r select 'adults unaffected', pg_temp.try($q$insert into conversation_participants(conversation_id,user_id) values('bbbbbbbb-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000003')$q$) and pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000002',auth.uid(),'x')$q$);
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000003');
insert into r select 'outsider learns nothing', not conversation_dm_limited('bbbbbbbb-0000-4000-8000-000000000001');
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000002');
insert into follows(follower_id,followee_id) values(auth.uid(),'aaaaaaaa-0000-4000-8000-000000000001');
insert into r select 'one-way follow still refused', not pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'x')$q$);
select pg_temp.as_user('aaaaaaaa-0000-4000-8000-000000000001');
insert into follows(follower_id,followee_id) values(auth.uid(),'aaaaaaaa-0000-4000-8000-000000000002');
insert into r select 'mutual follow can send', pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'x')$q$);
delete from follows where follower_id=auth.uid();
select set_my_dm_limit(false);
insert into r select 'adult answer lifts it', pg_temp.try($q$insert into messages(conversation_id,sender_id,body) values('bbbbbbbb-0000-4000-8000-000000000001',auth.uid(),'x')$q$);
reset role;
delete from auth.users where id='aaaaaaaa-0000-4000-8000-000000000001';

select ok(ok, n) from r;

select * from finish();
rollback;
