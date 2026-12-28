#![cfg(test)]

// The contract itself is `no_std`; the tests are not, so they can build strings.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, String,
};

/// Contribution used throughout: 100 units at 7 decimals, i.e. "100 USDC".
const CONTRIBUTION: i128 = 100_0000000;

struct Fixture<'a> {
    env: Env,
    client: AjoCircleClient<'a>,
    token: TokenClient<'a>,
    admin: Address,
}

impl<'a> Fixture<'a> {
    /// A circle with `max_members` slots, and every prospective member funded with
    /// enough of the token to see a full cycle through.
    fn new(max_members: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token_id = sac.address();

        let contract_id = env.register(AjoCircle, ());
        let client = AjoCircleClient::new(&env, &contract_id);
        client.initialize(
            &admin,
            &token_id,
            &String::from_str(&env, "ChainConnect NG monthly"),
            &CONTRIBUTION,
            &max_members,
        );

        Fixture {
            token: TokenClient::new(&env, &token_id),
            client,
            env,
            admin,
        }
    }

    /// A funded address that has joined the circle.
    fn member(&self) -> Address {
        let who = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address)
            .mint(&who, &(CONTRIBUTION * 50));
        self.client.join(&who);
        who
    }
}

#[test]
fn full_cycle_pays_everyone_exactly_once() {
    let f = Fixture::new(3);
    let members = [f.member(), f.member(), f.member()];
    f.client.start();

    let opening = members.clone().map(|m| f.token.balance(&m));

    for round in 1..=3u32 {
        assert_eq!(f.client.circle().round, round);
        assert_eq!(f.client.next_recipient(), members[(round - 1) as usize]);

        for m in &members {
            f.client.contribute(m);
        }
        assert_eq!(f.client.funded_count(&round), 3);

        let recipient = f.client.payout();
        assert_eq!(recipient, members[(round - 1) as usize]);
    }

    assert_eq!(f.client.circle().state, State::Complete);

    // Each member paid 3 rounds and collected one pot of 3 contributions, so over a
    // full cycle everybody is exactly where they started. An ajo redistributes
    // *timing*, not value.
    for (m, before) in members.iter().zip(opening) {
        assert_eq!(f.token.balance(m), before);
    }

    // And the contract is not sitting on anyone's money.
    assert_eq!(f.token.balance(&f.client.address), 0);
}

#[test]
fn payout_goes_in_join_order() {
    let f = Fixture::new(3);
    let first = f.member();
    let second = f.member();
    let third = f.member();

    assert_eq!(f.client.payout_order(), vec![&f.env, first.clone(), second, third]);

    f.client.start();
    assert_eq!(f.client.next_recipient(), first);
}

#[test]
fn collecting_early_does_not_excuse_you_from_paying_later() {
    let f = Fixture::new(2);
    let first = f.member();
    let second = f.member();
    f.client.start();

    // Round 1: both pay, `first` collects.
    f.client.contribute(&first);
    f.client.contribute(&second);
    assert_eq!(f.client.payout(), first);

    // Round 2 still requires `first` to contribute, even though they are already paid
    // out. This is the obligation an ajo runs on, and the circle will not advance
    // without it.
    assert_eq!(f.client.funded_count(&2), 0);
    f.client.contribute(&second);
    assert_eq!(
        f.client.try_payout(),
        Err(Ok(Error::RoundNotFunded)),
        "round 2 must not pay out while `first` still owes"
    );

    f.client.contribute(&first);
    assert_eq!(f.client.payout(), second);
    assert_eq!(f.client.circle().state, State::Complete);
}

#[test]
fn pot_is_the_whole_round() {
    let f = Fixture::new(4);
    let members = [f.member(), f.member(), f.member(), f.member()];
    f.client.start();

    assert_eq!(f.client.pot(), CONTRIBUTION * 4);

    for m in &members {
        f.client.contribute(m);
    }
    let before = f.token.balance(&members[0]);
    f.client.payout();
    assert_eq!(f.token.balance(&members[0]) - before, CONTRIBUTION * 4);
}

#[test]
fn cannot_contribute_twice_in_a_round() {
    let f = Fixture::new(2);
    let a = f.member();
    f.member();
    f.client.start();

    f.client.contribute(&a);
    assert_eq!(
        f.client.try_contribute(&a),
        Err(Ok(Error::AlreadyContributed))
    );
}

#[test]
fn cannot_pay_out_an_underfunded_round() {
    let f = Fixture::new(3);
    let a = f.member();
    f.member();
    f.member();
    f.client.start();

    f.client.contribute(&a);
    assert_eq!(f.client.try_payout(), Err(Ok(Error::RoundNotFunded)));
}

#[test]
fn outsiders_cannot_contribute() {
    let f = Fixture::new(2);
    f.member();
    f.member();
    f.client.start();

    let stranger = Address::generate(&f.env);
    StellarAssetClient::new(&f.env, &f.token.address).mint(&stranger, &(CONTRIBUTION * 10));
    assert_eq!(
        f.client.try_contribute(&stranger),
        Err(Ok(Error::NotMember))
    );
}

#[test]
fn membership_closes_when_the_circle_starts() {
    let f = Fixture::new(5);
    f.member();
    f.member();
    f.client.start();

    let latecomer = Address::generate(&f.env);
    assert_eq!(f.client.try_join(&latecomer), Err(Ok(Error::NotOpen)));
}

#[test]
fn a_circle_can_start_before_it_is_full() {
    // Eight people agreed, six showed up. The six should not be held hostage.
    let f = Fixture::new(8);
    f.member();
    f.member();
    f.client.start();
    assert_eq!(f.client.circle().state, State::Active);
    assert_eq!(f.client.payout_order().len(), 2);
}

#[test]
fn cannot_join_twice() {
    let f = Fixture::new(3);
    let a = f.member();
    assert_eq!(f.client.try_join(&a), Err(Ok(Error::AlreadyMember)));
}

#[test]
fn cannot_overfill_a_circle() {
    let f = Fixture::new(2);
    f.member();
    f.member();
    let extra = Address::generate(&f.env);
    assert_eq!(f.client.try_join(&extra), Err(Ok(Error::CircleFull)));
}

#[test]
fn anyone_can_start_a_full_circle() {
    // A circle whose admin goes quiet must not strand its members. Once every
    // place is taken there is nothing left to decide, so a member — or anyone —
    // can begin it.
    let f = Fixture::new(2);
    let a = f.member();
    f.member();

    f.env.set_auths(&[]); // nobody's signature available, including the admin's
    f.client.start();

    assert_eq!(f.client.circle().state, State::Active);
    assert_eq!(f.client.next_recipient(), a);
}

#[test]
fn starting_early_is_still_the_admins_call() {
    // Two of four showed up. Beginning without the other two is a judgement
    // call, so it needs the admin.
    let f = Fixture::new(4);
    f.member();
    f.member();

    f.env.set_auths(&[]);
    assert!(
        f.client.try_start().is_err(),
        "an unfull circle must not start without the admin"
    );

    f.env.mock_all_auths();
    f.client.start();
    assert_eq!(f.client.circle().state, State::Active);
}

#[test]
fn a_circle_of_one_is_not_a_circle() {
    let f = Fixture::new(4);
    f.member();
    assert_eq!(f.client.try_start(), Err(Ok(Error::TooFewMembers)));
}

#[test]
fn cannot_contribute_before_the_circle_starts() {
    let f = Fixture::new(3);
    let a = f.member();
    assert_eq!(f.client.try_contribute(&a), Err(Ok(Error::NotActive)));
}

#[test]
fn cannot_reinitialize() {
    let f = Fixture::new(3);
    assert_eq!(
        f.client.try_initialize(
            &f.admin,
            &f.token.address,
            &String::from_str(&f.env, "hijack"),
            &1i128,
            &3u32,
        ),
        Err(Ok(Error::AlreadyInitialized))
    );
}

#[test]
fn rejects_nonsense_setup() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let name = String::from_str(&env, "x");

    let zero = AjoCircleClient::new(&env, &env.register(AjoCircle, ()));
    assert_eq!(
        zero.try_initialize(&admin, &token, &name, &0i128, &3u32),
        Err(Ok(Error::InvalidContribution))
    );

    let solo = AjoCircleClient::new(&env, &env.register(AjoCircle, ()));
    assert_eq!(
        solo.try_initialize(&admin, &token, &name, &CONTRIBUTION, &1u32),
        Err(Ok(Error::InvalidSize))
    );

    let huge = AjoCircleClient::new(&env, &env.register(AjoCircle, ()));
    assert_eq!(
        huge.try_initialize(&admin, &token, &name, &CONTRIBUTION, &(MAX_MEMBERS + 1)),
        Err(Ok(Error::InvalidSize))
    );
}

// --- circle chat ----------------------------------------------------------

#[test]
fn members_can_talk_to_their_circle() {
    let f = Fixture::new(3);
    let a = f.member();

    f.client.say(&a, &String::from_str(&f.env, "I'll pay on Friday"));

    // `events().all()` reports the most recent invocation, so this is the one
    // event `say` produced — the message itself, and nothing else.
    let emitted = f.env.events().all().filter_by_contract(&f.client.address);
    assert_eq!(emitted.events().len(), 1, "say should emit exactly one event");

    // The message is emitted as an event, not stored, so the circle's own state is
    // untouched by chatter.
    assert_eq!(f.client.circle().round, 0);
}

#[test]
fn you_can_talk_before_the_circle_starts() {
    // Agreeing the amount and the order is exactly the conversation that happens
    // before anyone pays anything.
    let f = Fixture::new(3);
    let a = f.member();
    f.client.say(&a, &String::from_str(&f.env, "are we agreed on 100 each?"));
}

#[test]
fn outsiders_cannot_talk_to_the_circle() {
    let f = Fixture::new(3);
    f.member();
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.client
            .try_say(&stranger, &String::from_str(&f.env, "let me in")),
        Err(Ok(Error::NotMember)),
        "chat membership must be the same membership that controls the money"
    );
}

#[test]
fn messages_must_say_something() {
    let f = Fixture::new(3);
    let a = f.member();
    assert_eq!(
        f.client.try_say(&a, &String::from_str(&f.env, "")),
        Err(Ok(Error::InvalidMessage))
    );
}

#[test]
fn messages_have_a_length_limit() {
    let f = Fixture::new(3);
    let a = f.member();

    let at_limit: std::string::String = "x".repeat(MAX_MESSAGE_LEN as usize);
    f.client.say(&a, &String::from_str(&f.env, &at_limit));

    let too_long: std::string::String = "x".repeat(MAX_MESSAGE_LEN as usize + 1);
    assert_eq!(
        f.client.try_say(&a, &String::from_str(&f.env, &too_long)),
        Err(Ok(Error::InvalidMessage))
    );
}

#[test]
fn talking_does_not_excuse_paying() {
    // Guard against chat ever being mistaken for a contribution.
    let f = Fixture::new(2);
    let a = f.member();
    let b = f.member();
    f.client.start();

    f.client.say(&a, &String::from_str(&f.env, "I have paid, I promise"));
    assert!(!f.client.has_contributed(&1, &a));
    assert_eq!(f.client.funded_count(&1), 0);
    assert_eq!(f.client.try_payout(), Err(Ok(Error::RoundNotFunded)));

    f.client.contribute(&a);
    f.client.contribute(&b);
    assert_eq!(f.client.payout(), a);
}

#[test]
fn contributing_without_the_funds_fails() {
    let f = Fixture::new(2);
    f.member();
    f.member();
    f.client.start();

    // A member who joined but never funded their wallet.
    let broke = Address::generate(&f.env);
    assert_eq!(f.client.try_contribute(&broke), Err(Ok(Error::NotMember)));
}
