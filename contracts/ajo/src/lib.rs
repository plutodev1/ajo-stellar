#![no_std]

//! # Ajo — a rotating savings circle on Soroban
//!
//! An *ajo* (also called esusu, or more generally a ROSCA) is how a lot of Nigeria
//! saves. A fixed group agrees on an amount and a rhythm — say ₦20,000 a month.
//! Every round, everybody pays in, and one member takes the whole pot. Next round,
//! the next member takes it, until everyone has had a turn exactly once.
//!
//! The hard part has never been the maths. It is that the keeper holds the money
//! and the book, so the circle runs on trusting one person. This contract keeps
//! the book: membership and payout order are fixed when the circle starts, the pot
//! is held by the contract rather than a person, and the payout can be triggered by
//! anyone once the round is fully funded — including the member who is owed it.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

/// Upper bound on circle size. Members and per-round payment flags live in instance
/// storage, which is cheap to read but finite; capping the circle keeps every entry
/// comfortably inside the limit. Real ajo circles are rarely larger than this anyway.
const MAX_MEMBERS: u32 = 20;

/// Ledger TTL bookkeeping. A circle running monthly needs its storage to outlive the
/// gaps between rounds, so every state-changing call pushes the instance TTL out.
const TTL_THRESHOLD: u32 = 14 * 17280; // ~14 days in ledgers (~5s each)
const TTL_EXTEND: u32 = 90 * 17280; // ~90 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    NotOpen = 3,
    NotActive = 4,
    AlreadyMember = 5,
    CircleFull = 6,
    NotMember = 7,
    AlreadyContributed = 8,
    RoundNotFunded = 9,
    TooFewMembers = 10,
    InvalidContribution = 11,
    InvalidSize = 12,
    InvalidMessage = 13,
}

/// Longest message a member can post to the circle.
const MAX_MESSAGE_LEN: u32 = 280;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum State {
    /// Accepting members. Nobody has paid anything yet.
    Open = 0,
    /// Membership and payout order are frozen; rounds are running.
    Active = 1,
    /// Every member has taken a payout exactly once.
    Complete = 2,
}

#[contracttype]
#[derive(Clone)]
pub struct Circle {
    pub admin: Address,
    /// The asset everyone contributes in — a Stellar asset contract address
    /// (USDC on testnet, for example).
    pub token: Address,
    pub name: String,
    /// What each member owes per round, in the token's own stroops/units.
    pub contribution: i128,
    pub max_members: u32,
    /// The current round, 1-indexed. `0` while the circle is still Open.
    /// Round `n` pays out to the member who joined `n`th.
    pub round: u32,
    pub state: State,
    /// Ledger timestamp the current round opened at. `0` while Open.
    pub round_started: u64,
}

/// Events. Between them these are a complete, replayable record of the circle —
/// an indexer (or a member with a block explorer) can reconstruct who joined in
/// what order, who paid which round, and who collected what, without reading
/// contract state.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Joined {
    #[topic]
    pub member: Address,
    /// Position in the payout order, 1-indexed.
    pub position: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Started {
    pub members: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Contributed {
    #[topic]
    pub member: Address,
    pub round: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaidOut {
    #[topic]
    pub recipient: Address,
    pub round: u32,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Completed {
    pub rounds: u32,
}

/// A member talking to their circle. See [`AjoCircle::say`].
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Message {
    #[topic]
    pub member: Address,
    /// Which round the circle was on when this was said, so a reader can line
    /// messages up against what was happening at the time.
    pub round: u32,
    pub text: String,
}

#[contracttype]
pub enum DataKey {
    Circle,
    /// Join order. This *is* the payout order — first to join is first to collect.
    Members,
    /// (round, member) -> has paid this round.
    Paid(u32, Address),
    /// round -> how many members have paid, so we never loop to check.
    PaidCount(u32),
}

#[contract]
pub struct AjoCircle;

#[contractimpl]
impl AjoCircle {
    /// Open a new circle. Callable once.
    ///
    /// `contribution` is per member per round, denominated in `token`. The number of
    /// rounds is not set here — it is however many members end up joining, because
    /// every member takes exactly one payout.
    pub fn initialize(
        env: Env,
        admin: Address,
        token: Address,
        name: String,
        contribution: i128,
        max_members: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Circle) {
            return Err(Error::AlreadyInitialized);
        }
        if contribution <= 0 {
            return Err(Error::InvalidContribution);
        }
        if max_members < 2 || max_members > MAX_MEMBERS {
            return Err(Error::InvalidSize);
        }
        admin.require_auth();

        let circle = Circle {
            admin,
            token,
            name,
            contribution,
            max_members,
            round: 0,
            state: State::Open,
            round_started: 0,
        };
        env.storage().instance().set(&DataKey::Circle, &circle);
        env.storage()
            .instance()
            .set(&DataKey::Members, &Vec::<Address>::new(&env));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    /// Join an open circle. Joining costs nothing — the first money moves at
    /// `contribute`. Join order fixes payout order, which members can read with
    /// `payout_order` before the circle starts.
    pub fn join(env: Env, member: Address) -> Result<u32, Error> {
        member.require_auth();
        let circle = Self::load(&env)?;
        if circle.state != State::Open {
            return Err(Error::NotOpen);
        }

        let mut members = Self::members_raw(&env);
        if members.contains(&member) {
            return Err(Error::AlreadyMember);
        }
        if members.len() >= circle.max_members {
            return Err(Error::CircleFull);
        }

        members.push_back(member.clone());
        let position = members.len();
        env.storage().instance().set(&DataKey::Members, &members);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        Joined { member, position }.publish(&env);
        Ok(position)
    }

    /// Freeze membership and open round 1.
    ///
    /// A circle can start before it is full — a group of six that agreed on eight
    /// should not be stuck waiting on two people who never showed up. That is a
    /// judgement call, so only the admin may do it.
    ///
    /// Starting a circle that is already **full** is not a judgement call: every
    /// place is taken, the order is settled, and there is nothing left to decide.
    /// So anyone may do that — otherwise a circle whose admin goes quiet strands
    /// its members, all signed up and none able to begin.
    pub fn start(env: Env) -> Result<(), Error> {
        let mut circle = Self::load(&env)?;
        if circle.state != State::Open {
            return Err(Error::NotOpen);
        }
        let members = Self::members_raw(&env);
        if members.len() < 2 {
            return Err(Error::TooFewMembers);
        }
        if members.len() < circle.max_members {
            circle.admin.require_auth();
        }

        circle.state = State::Active;
        circle.round = 1;
        circle.round_started = env.ledger().timestamp();
        env.storage().instance().set(&DataKey::Circle, &circle);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        Started {
            members: Self::members_raw(&env).len(),
        }
        .publish(&env);
        Ok(())
    }

    /// Pay this round's contribution into the pot.
    ///
    /// Everyone pays every round, including the member collecting this round and
    /// members who have already collected. That symmetry is the whole point of an
    /// ajo: over a full cycle each member puts in exactly what they take out, and
    /// what they are really buying is *when* they get it.
    pub fn contribute(env: Env, member: Address) -> Result<(), Error> {
        member.require_auth();
        let circle = Self::load(&env)?;
        if circle.state != State::Active {
            return Err(Error::NotActive);
        }
        if !Self::members_raw(&env).contains(&member) {
            return Err(Error::NotMember);
        }

        let paid_key = DataKey::Paid(circle.round, member.clone());
        if env.storage().instance().has(&paid_key) {
            return Err(Error::AlreadyContributed);
        }

        token::Client::new(&env, &circle.token).transfer(
            &member,
            &env.current_contract_address(),
            &circle.contribution,
        );

        env.storage().instance().set(&paid_key, &true);
        let count = Self::paid_count(&env, circle.round) + 1;
        env.storage()
            .instance()
            .set(&DataKey::PaidCount(circle.round), &count);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        Contributed {
            member,
            round: circle.round,
            amount: circle.contribution,
        }
        .publish(&env);
        Ok(())
    }

    /// Release the round's pot to whoever's turn it is, then advance.
    ///
    /// Deliberately unpermissioned: the recipient is already fixed by join order and
    /// the amount is fixed by the contribution, so there is nothing for a caller to
    /// choose. Anyone can push the circle forward — nobody has to wait on the admin
    /// to be online to get paid.
    pub fn payout(env: Env) -> Result<Address, Error> {
        let mut circle = Self::load(&env)?;
        if circle.state != State::Active {
            return Err(Error::NotActive);
        }

        let members = Self::members_raw(&env);
        if Self::paid_count(&env, circle.round) < members.len() {
            return Err(Error::RoundNotFunded);
        }

        // Round n pays the nth member to have joined; `round` is 1-indexed.
        let recipient = members.get(circle.round - 1).unwrap();
        let pot = circle
            .contribution
            .checked_mul(members.len() as i128)
            .expect("pot overflow");

        token::Client::new(&env, &circle.token).transfer(
            &env.current_contract_address(),
            &recipient,
            &pot,
        );

        PaidOut {
            recipient: recipient.clone(),
            round: circle.round,
            amount: pot,
        }
        .publish(&env);

        if circle.round >= members.len() {
            circle.state = State::Complete;
            Completed {
                rounds: members.len(),
            }
            .publish(&env);
        } else {
            circle.round += 1;
            circle.round_started = env.ledger().timestamp();
        }
        env.storage().instance().set(&DataKey::Circle, &circle);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        Ok(recipient)
    }

    /// Say something to the circle.
    ///
    /// An ajo is held together by people knowing each other and chasing each other —
    /// the keeper's real job is as much social as financial. So the circle gets its
    /// own channel, and membership in it is the same membership that controls the
    /// money: only an address in the payout order can post, enforced here rather
    /// than by a moderator.
    ///
    /// Messages are emitted as events rather than stored. Nothing here reads them
    /// back, and nothing depends on them, so a circle's finances are unaffected by
    /// how much its members talk. The trade-off is that history lives as long as the
    /// network keeps events — see the README.
    pub fn say(env: Env, member: Address, text: String) -> Result<(), Error> {
        member.require_auth();
        let circle = Self::load(&env)?;
        if !Self::members_raw(&env).contains(&member) {
            return Err(Error::NotMember);
        }
        if text.len() == 0 || text.len() > MAX_MESSAGE_LEN {
            return Err(Error::InvalidMessage);
        }

        Message {
            member,
            round: circle.round,
            text,
        }
        .publish(&env);
        Ok(())
    }

    // --- views -------------------------------------------------------------

    pub fn circle(env: Env) -> Result<Circle, Error> {
        Self::load(&env)
    }

    /// Members in join order, which is also the order they collect in.
    pub fn payout_order(env: Env) -> Vec<Address> {
        Self::members_raw(&env)
    }

    /// Who collects the current round, if the circle is running.
    pub fn next_recipient(env: Env) -> Result<Address, Error> {
        let circle = Self::load(&env)?;
        if circle.state != State::Active {
            return Err(Error::NotActive);
        }
        Ok(Self::members_raw(&env).get(circle.round - 1).unwrap())
    }

    pub fn has_contributed(env: Env, round: u32, member: Address) -> bool {
        env.storage()
            .instance()
            .has(&DataKey::Paid(round, member))
    }

    /// How many of the circle's members have already paid into `round`.
    pub fn funded_count(env: Env, round: u32) -> u32 {
        Self::paid_count(&env, round)
    }

    /// What the current round pays out, once fully funded.
    pub fn pot(env: Env) -> Result<i128, Error> {
        let circle = Self::load(&env)?;
        Ok(circle.contribution * Self::members_raw(&env).len() as i128)
    }

    // --- internals ---------------------------------------------------------

    fn load(env: &Env) -> Result<Circle, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Circle)
            .ok_or(Error::NotInitialized)
    }

    fn members_raw(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Members)
            .unwrap_or_else(|| Vec::new(env))
    }

    fn paid_count(env: &Env, round: u32) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::PaidCount(round))
            .unwrap_or(0)
    }
}

mod test;
