#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, xdr::ToXdr, Address, BytesN, Env, String, Vec};

#[contracttype]
#[derive(Clone)]
pub struct Check { pub index: u32, pub value: String }

#[contracttype]
#[derive(Clone)]
pub struct Proof { pub index: u32, pub value: String, pub salt: BytesN<32> }

#[contracttype]
#[derive(Clone)]
pub struct Job {
    pub requester: Address,
    pub worker: Option<Address>,
    pub token: Address,
    pub amount: i128,
    pub rows_hash: BytesN<32>,
    pub checks_hash: BytesN<32>,
    pub rows: u32,
    pub status: u32,
    pub deadline: u64,
    pub reveal_deadline: u64,
    pub commitments: Vec<BytesN<32>>,
    pub checks: Vec<Check>,
}

#[contract]
pub struct EnnoiaEscrow;

fn read(e: &Env, id: &BytesN<32>) -> Job { e.storage().persistent().get(id).expect("job not found") }
fn save(e: &Env, id: &BytesN<32>, job: &Job) {
    e.storage().persistent().set(id, job);
    e.storage().persistent().extend_ttl(id, 100_000, 200_000);
}
fn hash_checks(e: &Env, id: &BytesN<32>, checks: &Vec<Check>, salt: &BytesN<32>) -> BytesN<32> {
    e.crypto().sha256(&(id.clone(), checks.clone(), salt.clone()).to_xdr(e)).to_bytes()
}
fn hash_answer(e: &Env, index: u32, value: &String, salt: &BytesN<32>) -> BytesN<32> {
    e.crypto().sha256(&(index, value.clone(), salt.clone()).to_xdr(e)).to_bytes()
}
fn payout(e: &Env, job: &Job, recipient: &Address) {
    token::Client::new(e, &job.token).transfer(&e.current_contract_address(), recipient, &job.amount);
}

#[contractimpl]
impl EnnoiaEscrow {
    pub fn post(e: Env, id: BytesN<32>, requester: Address, token: Address, amount: i128, rows_hash: BytesN<32>, checks_hash: BytesN<32>, rows: u32, seconds: u64) {
        requester.require_auth();
        assert!(rows >= 2 && rows <= 200 && amount > 0 && seconds >= 60 && seconds <= 86_400);
        assert!(!e.storage().persistent().has(&id), "duplicate job");
        token::Client::new(&e, &token).transfer(&requester, &e.current_contract_address(), &amount);
        let job = Job { requester, worker: None, token, amount, rows_hash, checks_hash, rows, status: 0, deadline: e.ledger().timestamp() + seconds, reveal_deadline: 0, commitments: Vec::new(&e), checks: Vec::new(&e) };
        save(&e, &id, &job);
    }
    pub fn get(e: Env, id: BytesN<32>) -> Option<Job> { e.storage().persistent().get(&id) }
    pub fn claim(e: Env, id: BytesN<32>, worker: Address) {
        worker.require_auth();
        let mut job = read(&e, &id);
        assert!(job.status == 0 && e.ledger().timestamp() < job.deadline && worker != job.requester);
        job.worker = Some(worker); job.status = 1; save(&e, &id, &job);
    }
    pub fn submit(e: Env, id: BytesN<32>, answers: Vec<BytesN<32>>) {
        let mut job = read(&e, &id);
        assert!(job.status == 1 && e.ledger().timestamp() < job.deadline && answers.len() == job.rows);
        job.worker.as_ref().unwrap().require_auth();
        job.commitments = answers; job.status = 2; job.reveal_deadline = e.ledger().timestamp() + 600; save(&e, &id, &job);
    }
    pub fn reveal(e: Env, id: BytesN<32>, checks: Vec<Check>, salt: BytesN<32>) {
        let mut job = read(&e, &id);
        assert!(job.status == 2 && e.ledger().timestamp() < job.reveal_deadline && checks.len() > 0 && checks.len() < job.rows);
        job.requester.require_auth();
        assert!(hash_checks(&e, &id, &checks, &salt) == job.checks_hash, "checks changed");
        let mut last: Option<u32> = None;
        for check in checks.iter() { assert!(check.index < job.rows && last.map_or(true, |x| check.index > x)); last = Some(check.index); }
        job.checks = checks; job.status = 3; job.reveal_deadline = e.ledger().timestamp() + 600; save(&e, &id, &job);
    }
    pub fn prove(e: Env, id: BytesN<32>, proofs: Vec<Proof>) -> bool {
        let mut job = read(&e, &id);
        assert!(job.status == 3 && e.ledger().timestamp() < job.reveal_deadline && proofs.len() == job.checks.len());
        job.worker.as_ref().unwrap().require_auth();
        let mut pass = true;
        for i in 0..proofs.len() {
            let proof = proofs.get(i).unwrap(); let check = job.checks.get(i).unwrap();
            assert!(proof.index == check.index);
            if proof.value != check.value || hash_answer(&e, proof.index, &proof.value, &proof.salt) != job.commitments.get(proof.index).unwrap() { pass = false; }
        }
        job.status = if pass { 4 } else { 5 };
        save(&e, &id, &job);
        if pass { payout(&e, &job, job.worker.as_ref().unwrap()); } else { payout(&e, &job, &job.requester); }
        pass
    }
    pub fn timeout(e: Env, id: BytesN<32>) {
        let mut job = read(&e, &id); let now = e.ledger().timestamp();
        assert!((job.status == 0 || job.status == 1) && now >= job.deadline || (job.status == 2 || job.status == 3) && now >= job.reveal_deadline);
        let recipient = if job.status == 2 { job.worker.as_ref().unwrap().clone() } else { job.requester.clone() };
        job.status = if job.status == 2 { 4 } else { 5 };
        save(&e, &id, &job); payout(&e, &job, &recipient);
    }
    pub fn cancel(e: Env, id: BytesN<32>) {
        let mut job = read(&e, &id);
        assert!(job.status == 0); job.requester.require_auth();
        job.status = 5; save(&e, &id, &job); payout(&e, &job, &job.requester);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};
    use soroban_sdk::{vec, String};

    fn setup() -> (Env, Address, Address, Address, Address, BytesN<32>) {
        let e = Env::default();
        e.mock_all_auths();
        let buyer = Address::generate(&e);
        let worker = Address::generate(&e);
        let admin = Address::generate(&e);
        let token = e.register_stellar_asset_contract(admin.clone());
        token::StellarAssetClient::new(&e, &token).mint(&buyer, &1000);
        let contract = e.register(EnnoiaEscrow, ());
        let id = BytesN::from_array(&e, &[1; 32]);
        (e, contract, buyer, worker, token, id)
    }
    fn post(e: &Env, c: &EnnoiaEscrowClient, buyer: &Address, token: &Address, id: &BytesN<32>, good: &str) -> BytesN<32> {
        let salt = BytesN::from_array(e, &[2; 32]);
        let checks = vec![e, Check { index: 0, value: String::from_str(e, good) }];
        let checks_hash = hash_checks(e, id, &checks, &salt);
        c.post(id, buyer, token, &100, &BytesN::from_array(e, &[3; 32]), &checks_hash, &2, &3600);
        salt
    }
    #[test]
    fn pays_worker_after_correct_proof() {
        let (e, contract, buyer, worker, token, id) = setup();
        let c = EnnoiaEscrowClient::new(&e, &contract);
        let salt = post(&e, &c, &buyer, &token, &id, "420");
        c.claim(&id, &worker);
        let a = hash_answer(&e, 0, &String::from_str(&e, "420"), &salt);
        c.submit(&id, &vec![&e, a, BytesN::from_array(&e, &[4; 32])]);
        c.reveal(&id, &vec![&e, Check { index: 0, value: String::from_str(&e, "420") }], &salt);
        assert!(c.prove(&id, &vec![&e, Proof { index: 0, value: String::from_str(&e, "420"), salt: salt.clone() }]));
        assert_eq!(token::Client::new(&e, &token).balance(&worker), 100);
        assert_eq!(token::Client::new(&e, &token).balance(&buyer), 900);
    }
    #[test]
    fn refunds_failed_proof() {
        let (e, contract, buyer, worker, token, id) = setup();
        let c = EnnoiaEscrowClient::new(&e, &contract);
        let salt = post(&e, &c, &buyer, &token, &id, "420");
        c.claim(&id, &worker);
        let a = hash_answer(&e, 0, &String::from_str(&e, "421"), &salt);
        c.submit(&id, &vec![&e, a, BytesN::from_array(&e, &[4; 32])]);
        c.reveal(&id, &vec![&e, Check { index: 0, value: String::from_str(&e, "420") }], &salt);
        assert!(!c.prove(&id, &vec![&e, Proof { index: 0, value: String::from_str(&e, "421"), salt }]));
        assert_eq!(token::Client::new(&e, &token).balance(&worker), 0);
        assert_eq!(token::Client::new(&e, &token).balance(&buyer), 1000);
    }
    #[test]
    fn deadline_refunds_unsubmitted_job() {
        let (e, contract, buyer, worker, token, id) = setup();
        let c = EnnoiaEscrowClient::new(&e, &contract);
        post(&e, &c, &buyer, &token, &id, "420");
        c.claim(&id, &worker);
        e.ledger().with_mut(|li| li.timestamp += 3600);
        c.timeout(&id);
        assert_eq!(token::Client::new(&e, &token).balance(&buyer), 1000);
    }
}
