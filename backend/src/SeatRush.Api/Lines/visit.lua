local waiting, called, inside, seen, order, pulse = KEYS[1], KEYS[2], KEYS[3], KEYS[4], KEYS[5], KEYS[6]
local action, person, hidden_number = ARGV[1], ARGV[2], ARGV[3]
local opens_at, limit, can_call = tonumber(ARGV[4]), tonumber(ARGV[5]), ARGV[6] == '1'
local early, turn, stay, absence = tonumber(ARGV[7]), tonumber(ARGV[8]), tonumber(ARGV[9]), tonumber(ARGV[10])
local MOST_CLEANED = 200
local KEPT_WITHOUT_VISITS = 3600000
local LONGEST_SILENCE = 5000
-- Redis saves every write to the disk. With thousands of people visiting each second, only what is getting old is written again.
local PULSE_INTERVAL = 1000
local SEEN_INTERVAL = absence / 12

local clock = redis.call('TIME')
local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
local has_opened = now >= opens_at

local function go_to_the_end(someone)
    redis.call('ZADD', waiting, redis.call('INCR', order), someone)
end

-- Open pages visit every second. When nobody did, the system was stopped, and that time counts against no one.
local last_visit = tonumber(redis.call('HGET', pulse, 'last') or now)
if now - last_visit > LONGEST_SILENCE then
    redis.call('HSET', pulse, 'resumed', now)
    for _, someone in ipairs(redis.call('ZRANGE', called, 0, -1)) do
        redis.call('ZADD', called, now + turn, someone)
    end
end
local is_new_pulse = now - last_visit >= PULSE_INTERVAL or redis.call('HEXISTS', pulse, 'last') == 0
if is_new_pulse then redis.call('HSET', pulse, 'last', now) end
local resumed = tonumber(redis.call('HGET', pulse, 'resumed') or 0)

redis.call('ZREMRANGEBYSCORE', inside, '-inf', now)
if now - resumed > absence then
    for _, absent in ipairs(redis.call('ZRANGEBYSCORE', seen, '-inf', now - absence, 'LIMIT', 0, MOST_CLEANED)) do
        redis.call('ZREM', waiting, absent)
        redis.call('ZREM', seen, absent)
    end
end
for _, late in ipairs(redis.call('ZRANGEBYSCORE', called, '-inf', now, 'LIMIT', 0, MOST_CLEANED)) do
    redis.call('ZREM', called, late)
    if redis.call('ZSCORE', seen, late) then go_to_the_end(late) end
end

local function keep_for_an_hour()
    for _, key in ipairs(KEYS) do
        if is_new_pulse or redis.call('PTTL', key) == -1 then redis.call('PEXPIRE', key, KEPT_WITHOUT_VISITS) end
    end
end

local function is_in(place)
    return redis.call('ZSCORE', place, person)
end

if action == 'join' and not (is_in(waiting) or is_in(called) or is_in(inside)) then
    if has_opened then
        go_to_the_end(person)
    elseif now >= opens_at - early then
        redis.call('ZADD', waiting, hidden_number, person)
    else
        keep_for_an_hour()
        return {'closed', 0, 0, opens_at - early - now}
    end
end
if is_in(waiting) or is_in(called) then
    local last_seen = tonumber(is_in(seen) or 0)
    if now - last_seen >= SEEN_INTERVAL then redis.call('ZADD', seen, now, person) end
end

if has_opened and can_call then
    local places = limit - redis.call('ZCARD', inside) - redis.call('ZCARD', called)
    if places > 0 then
        local next_people = redis.call('ZPOPMIN', waiting, places)
        for index = 1, #next_people, 2 do
            redis.call('ZADD', called, now + turn, next_people[index])
        end
    end
end

if action == 'enter' and is_in(called) then
    redis.call('ZREM', called, person)
    redis.call('ZREM', seen, person)
    redis.call('ZADD', inside, now + stay, person)
end

keep_for_an_hour()

local people = redis.call('ZCARD', waiting)
local leaves_at = is_in(inside)
if leaves_at then return {'inside', 0, people, leaves_at - now} end
local answers_until = is_in(called)
if answers_until then return {'called', 0, people, answers_until - now} end
local ahead = redis.call('ZRANK', waiting, person)
if not ahead then return {'none', 0, people, 0} end
if not has_opened then return {'early', 0, people, opens_at - now} end
return {'waiting', ahead + 1, people, 0}
