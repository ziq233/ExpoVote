// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

contract ExpoVote {
    enum Phase {
        Pending,
        Voting,
        AwaitingFinalization,
        Finalized
    }

    enum Outcome {
        Pending,
        InsufficientParticipants,
        Awarded
    }

    struct Candidate {
        string name;
        uint256 votes;
    }

    error InvalidCandidateCount();
    error InvalidSchedule();
    error InvalidParticipationThreshold();
    error OnlyOrganizer();
    error EligibilityClosed();
    error VotingClosed();
    error IneligibleVoter();
    error AlreadyVoted();
    error InvalidSelectionCount();
    error InvalidCandidate(uint256 candidateId);
    error DuplicateCandidate(uint256 candidateId);
    error FinalizationTooEarly();
    error AlreadyFinalized();

    event EligibilityChanged(address indexed voter, bool isEligible);
    event BallotCast(address indexed voter, uint256[] selections);
    event ElectionFinalized(Outcome outcome, uint256 participantCount, uint256[] winnerIds);

    address public immutable organizer;
    uint256 public immutable startTime;
    uint256 public immutable endTime;
    uint256 public immutable minParticipants;

    Candidate[] public candidates;
    mapping(address => bool) public eligible;
    mapping(address => bool) public hasVoted;
    uint256 public participantCount;
    uint256 public totalSelections;
    Outcome public outcome;
    uint256[] private winnerIds;

    constructor(
        string[] memory candidateNames,
        uint256 votingStart,
        uint256 votingEnd,
        uint256 minimumParticipation
    ) {
        if (candidateNames.length < 2 || candidateNames.length > 20) {
            revert InvalidCandidateCount();
        }
        if (votingStart <= block.timestamp || votingEnd <= votingStart) revert InvalidSchedule();
        if (minimumParticipation == 0) revert InvalidParticipationThreshold();

        organizer = msg.sender;
        startTime = votingStart;
        endTime = votingEnd;
        minParticipants = minimumParticipation;

        for (uint256 i; i < candidateNames.length; ++i) {
            candidates.push(Candidate({name: candidateNames[i], votes: 0}));
        }
    }

    function setEligibility(address voter, bool isEligible) external {
        if (msg.sender != organizer) revert OnlyOrganizer();
        if (block.timestamp >= startTime) revert EligibilityClosed();

        eligible[voter] = isEligible;
        emit EligibilityChanged(voter, isEligible);
    }

    function vote(uint256[] calldata selections) external {
        if (block.timestamp < startTime || block.timestamp >= endTime) revert VotingClosed();
        if (!eligible[msg.sender]) revert IneligibleVoter();
        if (hasVoted[msg.sender]) revert AlreadyVoted();

        uint256 selectionCount = selections.length;
        if (selectionCount == 0 || selectionCount > 3) revert InvalidSelectionCount();

        for (uint256 i; i < selectionCount; ++i) {
            uint256 candidateId = selections[i];
            if (candidateId >= candidates.length) revert InvalidCandidate(candidateId);
            for (uint256 j; j < i; ++j) {
                if (selections[j] == candidateId) revert DuplicateCandidate(candidateId);
            }
        }

        hasVoted[msg.sender] = true;
        ++participantCount;
        totalSelections += selectionCount;
        for (uint256 i; i < selectionCount; ++i) {
            ++candidates[selections[i]].votes;
        }
        emit BallotCast(msg.sender, selections);
    }

    function finalize() external {
        if (block.timestamp < endTime) revert FinalizationTooEarly();
        if (outcome != Outcome.Pending) revert AlreadyFinalized();

        if (participantCount < minParticipants) {
            outcome = Outcome.InsufficientParticipants;
        } else {
            uint256 highestVotes;
            uint256 count = candidates.length;
            for (uint256 i; i < count; ++i) {
                uint256 votes = candidates[i].votes;
                if (votes > highestVotes) highestVotes = votes;
            }
            for (uint256 i; i < count; ++i) {
                if (candidates[i].votes == highestVotes) winnerIds.push(i);
            }
            outcome = Outcome.Awarded;
        }

        emit ElectionFinalized(outcome, participantCount, winnerIds);
    }

    function phase() external view returns (Phase) {
        if (outcome != Outcome.Pending) return Phase.Finalized;
        if (block.timestamp < startTime) return Phase.Pending;
        if (block.timestamp < endTime) return Phase.Voting;
        return Phase.AwaitingFinalization;
    }

    function candidateCount() external view returns (uint256) {
        return candidates.length;
    }

    function getWinnerIds() external view returns (uint256[] memory) {
        return winnerIds;
    }
}
