-- The loan ledger is append-only; corrections are reversals that exactly cancel the original.
CREATE TRIGGER loan_transactions_append_only
  BEFORE UPDATE OR DELETE ON loan_transactions
  FOR EACH ROW EXECUTE FUNCTION colowo_forbid_modify();
--> statement-breakpoint
CREATE TRIGGER loan_transactions_no_truncate
  BEFORE TRUNCATE ON loan_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION colowo_forbid_modify();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION colowo_check_loan_reversal() RETURNS trigger AS $$
DECLARE orig loan_transactions%ROWTYPE;
BEGIN
  IF NEW.reverses_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO orig FROM loan_transactions WHERE id = NEW.reverses_id;
  IF orig.type = 'reversal' THEN
    RAISE EXCEPTION 'a reversal cannot be reversed' USING ERRCODE = 'check_violation';
  END IF;
  IF orig.loan_id <> NEW.loan_id OR orig.period <> NEW.period OR orig.amount_kobo <> -NEW.amount_kobo THEN
    RAISE EXCEPTION 'reversal must cancel loan transaction % exactly', orig.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER loan_reversal_check
  BEFORE INSERT ON loan_transactions
  FOR EACH ROW EXECUTE FUNCTION colowo_check_loan_reversal();
--> statement-breakpoint

-- A loan account's agreed terms never change; only its status moves (active ⇄ completed).
CREATE OR REPLACE FUNCTION colowo_loan_account_terms_fixed() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'loan accounts cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.member_id, NEW.application_id, NEW.offer_id, NEW.principal_kobo, NEW.interest_kobo, NEW.total_kobo,
      NEW.instalment_kobo, NEW.tenure_months, NEW.first_repayment_period, NEW.disbursed_on)
     IS DISTINCT FROM
     (OLD.member_id, OLD.application_id, OLD.offer_id, OLD.principal_kobo, OLD.interest_kobo, OLD.total_kobo,
      OLD.instalment_kobo, OLD.tenure_months, OLD.first_repayment_period, OLD.disbursed_on) THEN
    RAISE EXCEPTION 'loan terms cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER loan_accounts_terms_fixed
  BEFORE UPDATE OR DELETE ON loan_accounts
  FOR EACH ROW EXECUTE FUNCTION colowo_loan_account_terms_fixed();
