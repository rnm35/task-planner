/* eslint-disable react/prop-types */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { clearBoard } from "@/http/api";

const ClearBoardDialogContent = ({ id, board_name, setIsClearDialogOpen }) => {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: clearBoard,
    onSuccess: () => {
      // Invalidate and refetch
      queryClient.invalidateQueries({ queryKey: ["tasks", id] });
      setIsClearDialogOpen(false);
    },
  });

  const handleClear = () => {
    mutation.mutate(id);
  };
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Clear this Board?</DialogTitle>
        <DialogDescription>
          Are you sure you want to clear the{" "}
          <span className="font-bold">{board_name}</span> board? This action
          will remove all tasks and cannot be reversed.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Cancel</Button>
        </DialogClose>
        <Button variant="destructive" onClick={handleClear} type="submit">
          Clear
        </Button>
      </DialogFooter>
    </DialogContent>
  );
};

export default ClearBoardDialogContent;
